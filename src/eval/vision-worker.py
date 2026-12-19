#!/usr/bin/env python3
"""
vision-worker.py — Warm Persistent High-Precision Vision Telemetry & IPC Kernel
===============================================================================
Supports persistent JSONL stdio IPC (`--worker`, default) and single-shot stdin JSON (`--once`).
Pairs with `vision_ocr_views.py` so each module stays compact (<380 LOC), context-managed,
and free of silent exception swallowing.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import math
import os
import sys
import time
import traceback
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
from PIL import ExifTags, Image, ImageOps

THIS_FILE = Path(__file__).resolve()
EVAL_DIR = THIS_FILE.parent
REPO_ROOT = EVAL_DIR.parent.parent
PHOTOMANIP_SCRIPTS = REPO_ROOT / "skills" / "photomanip" / "scripts"
for extra_p in (str(EVAL_DIR), str(PHOTOMANIP_SCRIPTS)):
    if os.path.isdir(extra_p) and extra_p not in sys.path:
        sys.path.insert(0, extra_p)

from vision_ocr_views import (  # noqa: E402
    get_open_clip,
    get_rapid_ocr,
    get_tesseract,
    make_clip_thumbs_b64,
    render_precision_view,
    run_multilingual_ocr,
    semantic_classify_batch,
    semantic_classify_thumbs_b64,
)

logger = logging.getLogger("vision_worker")
EXIF_NAME_BY_ID = {k: v for k, v in ExifTags.TAGS.items()}

_STUDENT_ENGINE: Any = None
_STUDENT_CHECKED = False


def _get_student_engine() -> Any:
    global _STUDENT_ENGINE, _STUDENT_CHECKED
    if _STUDENT_CHECKED:
        return _STUDENT_ENGINE
    _STUDENT_CHECKED = True
    try:
        from visual_rag_aesthetics import DEFAULT_STUDENT_NPZ, VisualRAGAesthetics  # type: ignore
        if Path(DEFAULT_STUDENT_NPZ).is_file():
            _STUDENT_ENGINE = VisualRAGAesthetics()
    except (ImportError, OSError, ValueError, RuntimeError) as exc:
        logger.debug("Student-v14 aesthetic network unavailable: %s", exc)
        _STUDENT_ENGINE = None
    return _STUDENT_ENGINE


def _safe_exif_summary(im: Image.Image) -> Dict[str, Any]:
    summary: Dict[str, Any] = {}
    try:
        exif = im.getexif()
        if not exif:
            return summary
        wanted = {
            "Make": "make",
            "Model": "model",
            "Software": "software",
            "DateTime": "dateTime",
            "DateTimeOriginal": "dateTimeOriginal",
            "Orientation": "orientation",
        }
        for tag_id, val in exif.items():
            tag_name = EXIF_NAME_BY_ID.get(tag_id, "")
            if tag_name in wanted and val is not None:
                s = str(val).strip().strip("\x00")
                if s:
                    summary[wanted[tag_name]] = s[:80]
            elif tag_name == "GPSInfo" and val:
                summary["hasGps"] = True
        ifd = exif.get_ifd(0x8769)
        if ifd:
            exif_sub = {
                "ISOSpeedRatings": "iso",
                "PhotographicSensitivity": "iso",
                "FNumber": "fNumber",
                "ExposureTime": "exposureTime",
                "FocalLength": "focalLengthMm",
                "LensModel": "lens",
                "DateTimeOriginal": "dateTimeOriginal",
            }
            for tid, v in ifd.items():
                tname = EXIF_NAME_BY_ID.get(tid, "")
                if tname not in exif_sub or v is None:
                    continue
                if tname in ("FNumber", "FocalLength"):
                    summary[exif_sub[tname]] = round(float(v), 2)
                elif tname == "ExposureTime":
                    fv = float(v)
                    summary["exposureTime"] = f"1/{int(round(1.0 / fv))}" if 0 < fv < 0.5 else f"{fv:.3g}s"
                else:
                    s = str(v).strip().strip("\x00")
                    if s:
                        summary[exif_sub[tname]] = s[:80]
    except (AttributeError, KeyError, TypeError, ValueError, OSError) as exc:
        logger.debug("EXIF parse partial skip: %s", exc)
    return summary


def _compute_dhash_hex(gray_9x8: np.ndarray) -> str:
    diff = gray_9x8[:, 1:] > gray_9x8[:, :-1]
    bits = 0
    for b in diff.flatten():
        bits = (bits << 1) | (1 if bool(b) else 0)
    return f"{bits:016x}"


def _compute_phash_hex(gray_32x32: np.ndarray) -> str:
    dct = cv2.dct(gray_32x32.astype(np.float32))
    low = dct[:8, :8].flatten()
    med = float(np.median(low[1:]))
    bits = 0
    for val in low:
        bits = (bits << 1) | (1 if float(val) > med else 0)
    return f"{bits:016x}"


def _dominant_palette_hex(rgb_small: np.ndarray, k: int = 5) -> List[str]:
    pts = rgb_small.reshape(-1, 3)
    if len(pts) == 0:
        return ["#000000"]
    sample = pts[:: max(1, len(pts) // 2048)].astype(np.float32)
    if len(sample) < k:
        return [f"#{int(c[0]):02x}{int(c[1]):02x}{int(c[2]):02x}" for c in sample]
    quant = (sample // 32.0).astype(np.int32)
    keys = quant[:, 0] * 64 + quant[:, 1] * 8 + quant[:, 2]
    _, inv, counts = np.unique(keys, return_inverse=True, return_counts=True)
    colors: List[str] = []
    for idx in np.argsort(-counts)[:k]:
        mean_rgb = np.clip(np.round(sample[inv == idx].mean(axis=0)), 0, 255).astype(int)
        colors.append(f"#{int(mean_rgb[0]):02x}{int(mean_rgb[1]):02x}{int(mean_rgb[2]):02x}")
    return colors


def _compute_optical_and_saliency(rgb_proxy: np.ndarray, has_alpha: bool, alpha_cov: float, has_camera_exif: bool, orig_w: int, orig_h: int) -> Dict[str, Any]:
    h, w = rgb_proxy.shape[:2]
    gray = cv2.cvtColor(rgb_proxy, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0
    lap = cv2.Laplacian(gray, cv2.CV_32F, ksize=3)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    gmag2 = gx ** 2 + gy ** 2
    gmag = np.sqrt(gmag2)

    global_lap_var = float(lap.var()) * 10000.0
    global_ten = float(np.mean(gmag2)) * 1000.0

    lab = cv2.cvtColor(rgb_proxy, cv2.COLOR_RGB2LAB).astype(np.float32)
    l_chan = lab[:, :, 0] * (100.0 / 255.0)
    lab_blur = cv2.GaussianBlur(lab, (0, 0), max(4.0, min(h, w) * 0.03))
    b_strip = max(4, min(h, w) // 16)
    border_lab = np.concatenate([
        lab_blur[:b_strip, :, :].reshape(-1, 3),
        lab_blur[-b_strip:, :, :].reshape(-1, 3),
        lab_blur[:, :b_strip, :].reshape(-1, 3),
        lab_blur[:, -b_strip:, :].reshape(-1, 3),
    ], axis=0)
    obj_dist = np.linalg.norm(lab_blur - np.median(border_lab, axis=0), axis=2)
    obj_dist = obj_dist / (float(np.percentile(obj_dist, 99.0)) + 1e-6)
    ycrcb = cv2.cvtColor(rgb_proxy, cv2.COLOR_RGB2YCrCb)
    skin_m = ((ycrcb[:, :, 1] >= 133) & (ycrcb[:, :, 1] <= 173) & (ycrcb[:, :, 2] >= 77) & (ycrcb[:, :, 2] <= 127)).astype(np.float32)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    c_bias = np.exp(-0.50 * (((xx / max(w - 1, 1) - 0.5) * 2.0) ** 2 + ((yy / max(h - 1, 1) - 0.5) * 2.0) ** 2))
    sal_map = np.clip((0.74 * np.clip(obj_dist, 0, 1) + 0.26 * cv2.GaussianBlur(skin_m, (0, 0), 3.0)) * (0.50 + 0.50 * c_bias), 0.0, 1.0)

    subj_mask = sal_map >= float(np.percentile(sal_map, 82))
    bg_mask = sal_map <= float(np.percentile(sal_map, 45))
    subj_lap = float(lap[subj_mask].var()) * 10000.0 if subj_mask.sum() > 48 else global_lap_var
    subj_ten = float(np.mean(gmag2[subj_mask])) * 1000.0 if subj_mask.sum() > 48 else global_ten
    bg_ten = float(np.mean(gmag2[bg_mask])) * 1000.0 if bg_mask.sum() > 48 else global_ten
    focus_ratio = float((subj_ten + 0.25) / (bg_ten + 0.25))

    lap_abs = np.abs(lap)
    subj_acut = float(np.percentile(lap_abs[subj_mask], 97) / (np.percentile(gmag[subj_mask], 97) + 1e-4)) if subj_mask.sum() > 48 else 0.5
    bg_acut = float(np.percentile(lap_abs[bg_mask], 97) / (np.percentile(gmag[bg_mask], 97) + 1e-4)) if bg_mask.sum() > 48 else 0.5
    acut_ratio = float((subj_acut + 0.02) / (bg_acut + 0.02))

    gx_e, gy_e, gxy_e = float(np.mean(gx ** 2)) + 1e-8, float(np.mean(gy ** 2)) + 1e-8, float(np.mean(gx * gy))
    det_t = math.sqrt(max(0.0, (gx_e - gy_e) ** 2 + 4.0 * gxy_e ** 2))
    lam_min = max(1e-8, 0.5 * (gx_e + gy_e - det_t))
    dir_blur_ratio = float((0.5 * (gx_e + gy_e + det_t)) / lam_min)

    ys, xs = np.where(sal_map >= float(np.percentile(sal_map, 80)))
    if len(xs) > 16:
        x0, x1 = float(np.percentile(xs, 3)) / max(w, 1), float(np.percentile(xs, 97)) / max(w, 1)
        y0, y1 = float(np.percentile(ys, 3)) / max(h, 1), float(np.percentile(ys, 97)) / max(h, 1)
        saliency_roi = {"x": round(max(0.0, min(0.95, x0)), 4), "y": round(max(0.0, min(0.95, y0)), 4), "w": round(max(0.05, min(1.0 - x0, x1 - x0)), 4), "h": round(max(0.05, min(1.0 - y0, y1 - y0)), 4)}
    else:
        saliency_roi = {"x": 0.15, "y": 0.15, "w": 0.7, "h": 0.7}

    flat_pct = float(np.mean(gmag < 0.015))
    high_edge_pct = float(np.mean(gmag > 0.22))
    white_bg_pct = float(np.mean((l_chan > 90.0) & (np.abs(lab[:, :, 1] - 128.0) < 6.0) & (np.abs(lab[:, :, 2] - 128.0) < 6.0)))
    dark_ui_pct = float(np.mean((l_chan < 18.0) & (gmag < 0.012)))
    std_screen = (orig_w, orig_h) in {(1920, 1080), (2560, 1440), (3840, 2160), (1440, 900), (1280, 720), (1080, 1920), (1080, 2400), (1170, 2532)}

    if has_alpha and alpha_cov < 0.96:
        content_type = "transparent_asset"
    elif not has_camera_exif and white_bg_pct >= 0.48 and high_edge_pct >= 0.03:
        content_type = "document_text" if orig_h >= orig_w * 0.85 else "diagram_chart"
    elif not has_camera_exif and (std_screen or (flat_pct >= 0.62 and (dark_ui_pct >= 0.25 or white_bg_pct >= 0.25))):
        content_type = "ui_screenshot"
    elif float(skin_m.mean()) >= 0.08:
        content_type = "portrait_people"
    else:
        content_type = "photo_natural"

    student = _get_student_engine()
    neural_ava: Optional[float] = None
    neural_crop: Optional[float] = None
    defect_probs: Dict[str, float] = {}
    emb_vec: Optional[np.ndarray] = None
    horizon_deg = 0.0
    if student is not None:
        try:
            pred = student.evaluate_rgb(rgb_proxy, orig_aspect=float(orig_w) / max(orig_h, 1))
            neural_ava = round(float(pred.get("neural_ava_score_100", pred.get("aesthetic_score", 70.0))), 2)
            neural_crop = round(float(pred.get("neural_crop_score_100", 75.0)), 2)
            defect_probs = {k: round(float(v), 4) for k, v in (pred.get("defect_probs") or {}).items()}
            horizon_deg = round(float((pred.get("telemetry") or {}).get("horizon_angle_deg", 0.0)), 2)
            if pred.get("embedding") is not None:
                emb_vec = np.asarray(pred["embedding"], dtype=np.float16)
        except (ValueError, RuntimeError, KeyError, TypeError) as exc:
            logger.debug("Student-v14 evaluation fallback: %s", exc)

    if emb_vec is None:
        raw_v = np.concatenate([cv2.resize(lab, (4, 4), interpolation=cv2.INTER_AREA).flatten() / 255.0, cv2.dct(cv2.resize(gray, (16, 16), interpolation=cv2.INTER_AREA))[:4, :4].flatten()]).astype(np.float32)
        emb_vec = (raw_v / (float(np.linalg.norm(raw_v)) + 1e-6)).astype(np.float16)

    p_blur, p_mot, p_wf = float(defect_probs.get("blurry_out_of_focus", 0.0)), float(defect_probs.get("motion_blur", 0.0)), float(defect_probs.get("wrong_focus", 0.0))
    is_synth = content_type in ("document_text", "diagram_chart", "ui_screenshot", "transparent_asset")
    flags: List[str] = []
    if not is_synth:
        is_blurry = (global_ten < 4.2 and global_lap_var < 11.5) or (subj_ten < 2.8 and bg_ten < 4.8) or (p_blur >= 0.78 and global_ten < 8.5)
        if is_blurry:
            flags.append("BLURRY_OUT_OF_FOCUS")
        elif dir_blur_ratio >= 3.6 and (lam_min * 1000.0) < 4.2:
            flags.append("MOTION_BLUR")
        if (not is_blurry) and focus_ratio < 0.42 and acut_ratio < 0.65 and subj_acut < 0.44 and bg_ten >= 12.0:
            flags.append("WRONG_FOCUS")
        if abs(horizon_deg) >= 3.2 and content_type == "photo_natural":
            flags.append("TILTED_HORIZON")
    elif global_ten < 1.2 and global_lap_var < 4.0:
        flags.append("BLURRY_OUT_OF_FOCUS")

    clip_sh, clip_hi, luma_std = float(np.mean(l_chan < 2.0)), float(np.mean(l_chan > 98.5)), float(l_chan.std())
    if not is_synth and clip_sh > 0.38 and float(l_chan.mean()) < 22.0:
        flags.append("UNDEREXPOSED")
    if not is_synth and clip_hi > 0.35 and float(l_chan.mean()) > 82.0:
        flags.append("OVEREXPOSED")
    if luma_std < 5.0:
        flags.append("LOW_CONTRAST")

    sharp_norm = float(np.clip(math.log1p(subj_lap) / math.log1p(65.0), 0.0, 1.0))
    ten_norm = float(np.clip(math.log1p(subj_ten) / math.log1p(32.0), 0.0, 1.0))
    optical_score = round(float(np.clip(100.0 * (0.45 * sharp_norm + 0.55 * ten_norm) * (1.0 - 0.35 * max(p_blur, p_mot, p_wf)), 0.0, 100.0)), 1)
    if "BLURRY_OUT_OF_FOCUS" in flags:
        optical_score = min(optical_score, 34.0)
    elif "MOTION_BLUR" in flags or "WRONG_FOCUS" in flags:
        optical_score = min(optical_score, 40.0)

    return {
        "sharpnessScore": optical_score,
        "laplacianVar": round(global_lap_var, 2),
        "tenengrad": round(global_ten, 2),
        "subjectFocusRatio": round(focus_ratio, 3),
        "acutanceRatio": round(acut_ratio, 3),
        "dirBlurRatio": round(dir_blur_ratio, 2),
        "horizonTiltDeg": horizon_deg,
        "lumaMean": round(float(l_chan.mean()), 1),
        "lumaStd": round(luma_std, 1),
        "clippedShadowsPct": round(clip_sh * 100.0, 2),
        "clippedHighlightsPct": round(clip_hi * 100.0, 2),
        "neuralAvaScore": neural_ava,
        "neuralCropScore": neural_crop,
        "defectProbs": defect_probs if defect_probs else None,
        "qualityFlags": flags,
        "contentTypeHint": content_type,
        "hasTextLikely": bool(is_synth or (high_edge_pct >= 0.045 and flat_pct >= 0.45)),
        "saliencyRoi": saliency_roi,
        "embeddingF16B64": base64.b64encode(emb_vec.tobytes()).decode("ascii"),
    }


def analyze_single_telemetry(path_str: str, include_sha256: bool = False) -> Dict[str, Any]:
    t0 = time.perf_counter()
    st = os.stat(path_str)
    sha_hex = ""
    if include_sha256 or st.st_size <= 16 * 1024 * 1024:
        h = hashlib.sha256()
        with open(path_str, "rb") as f:
            for chunk in iter(lambda: f.read(1048576), b""):
                h.update(chunk)
        sha_hex = h.hexdigest()

    with Image.open(path_str) as raw_im:
        src_fmt = (raw_im.format or Path(path_str).suffix.lstrip(".")).upper()
        exif_summary = _safe_exif_summary(raw_im)
        im = ImageOps.exif_transpose(raw_im)
        orig_w, orig_h = im.size
        has_alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
        alpha_cov = 1.0
        if has_alpha:
            rgba = im.convert("RGBA")
            alpha_cov = round(float(np.mean((np.asarray(rgba.getchannel("A"), dtype=np.float32) / 255.0) > 0.05)), 4)
            work_im = Image.new("RGB", rgba.size, (255, 255, 255))
            work_im.paste(rgba, mask=rgba.getchannel("A"))
            rgba.close()
        else:
            work_im = im.convert("RGB")
        try:
            sc = min(1.0, 640.0 / max(orig_w, orig_h, 1))
            if sc < 1.0:
                proxy_im = work_im.resize((max(16, int(round(orig_w * sc))), max(16, int(round(orig_h * sc)))), Image.Resampling.BOX if sc < 0.5 else Image.Resampling.LANCZOS)
                try:
                    rgb_proxy = np.asarray(proxy_im, dtype=np.uint8)
                finally:
                    proxy_im.close()
            else:
                rgb_proxy = np.asarray(work_im, dtype=np.uint8)
        finally:
            work_im.close()

    gray_proxy = cv2.cvtColor(rgb_proxy, cv2.COLOR_RGB2GRAY)
    has_cam_exif = bool(exif_summary.get("make") or exif_summary.get("model") or exif_summary.get("iso"))
    opt = _compute_optical_and_saliency(rgb_proxy, has_alpha, alpha_cov, has_cam_exif, orig_w, orig_h)
    return {
        "ok": True,
        "path": path_str,
        "fileSize": st.st_size,
        "mtimeMs": int(st.st_mtime * 1000),
        "sha256": sha_hex or None,
        "format": src_fmt,
        "width": orig_w,
        "height": orig_h,
        "megapixels": round((orig_w * orig_h) / 1_000_000.0, 2),
        "aspectRatio": round(orig_w / max(orig_h, 1), 4),
        "hasAlpha": has_alpha,
        "alphaCoverage": alpha_cov,
        "exif": exif_summary if exif_summary else None,
        "dHash": _compute_dhash_hex(cv2.resize(gray_proxy, (9, 8), interpolation=cv2.INTER_AREA)),
        "pHash": _compute_phash_hex(cv2.resize(gray_proxy, (32, 32), interpolation=cv2.INTER_AREA)),
        "dominantColors": _dominant_palette_hex(rgb_proxy, k=5),
        **opt,
        "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 1),
    }


def compare_pair(path_a: str, path_b: str) -> Dict[str, Any]:
    t0 = time.perf_counter()
    tele_a = analyze_single_telemetry(path_a, include_sha256=True)
    tele_b = analyze_single_telemetry(path_b, include_sha256=True)
    with Image.open(path_a) as ia, Image.open(path_b) as ib:
        im_a, im_b = ImageOps.exif_transpose(ia).convert("RGB"), ImageOps.exif_transpose(ib).convert("RGB")
        try:
            tw = min(1024, max(im_a.width, im_b.width))
            th = max(32, int(round(tw * (im_a.height / max(im_a.width, 1)))))
            ra, rb = im_a.resize((tw, th), Image.Resampling.LANCZOS), im_b.resize((tw, th), Image.Resampling.LANCZOS)
            try:
                arr_a, arr_b = np.asarray(ra, dtype=np.float32), np.asarray(rb, dtype=np.float32)
            finally:
                ra.close()
                rb.close()
        finally:
            im_a.close()
            im_b.close()

    gray_a = cv2.cvtColor(arr_a.astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
    gray_b = cv2.cvtColor(arr_b.astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
    c1, c2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    mu1, mu2 = cv2.GaussianBlur(gray_a, (11, 11), 1.5), cv2.GaussianBlur(gray_b, (11, 11), 1.5)
    sigma1_sq = cv2.GaussianBlur(gray_a ** 2, (11, 11), 1.5) - mu1 ** 2
    sigma2_sq = cv2.GaussianBlur(gray_b ** 2, (11, 11), 1.5) - mu2 ** 2
    sigma12 = cv2.GaussianBlur(gray_a * gray_b, (11, 11), 1.5) - mu1 * mu2
    ssim_mean = float(np.mean(((2 * mu1 * mu2 + c1) * (2 * sigma12 + c2)) / ((mu1 ** 2 + mu2 ** 2 + c1) * (sigma1_sq + sigma2_sq + c2))))

    lab_a = cv2.cvtColor(arr_a.astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    lab_b = cv2.cvtColor(arr_b.astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    lab_a[:, :, 0] *= 100.0 / 255.0
    lab_b[:, :, 0] *= 100.0 / 255.0
    de_map = np.linalg.norm(lab_a - lab_b, axis=2)
    ys, xs = np.where(cv2.GaussianBlur(de_map, (0, 0), 6.0) >= max(2.0, float(np.percentile(de_map, 90))))
    max_diff_roi = {"x": round(float(xs.min()) / tw, 4), "y": round(float(ys.min()) / th, 4), "w": round(max(0.05, float(xs.max() - xs.min()) / tw), 4), "h": round(max(0.05, float(ys.max() - ys.min()) / th), 4)} if len(xs) > 8 else {"x": 0.0, "y": 0.0, "w": 1.0, "h": 1.0}

    return {
        "ok": True,
        "exactByteMatch": bool(tele_a.get("sha256") and tele_a.get("sha256") == tele_b.get("sha256")),
        "ssim": round(ssim_mean, 4),
        "meanDeltaE": round(float(np.mean(de_map)), 2),
        "p95DeltaE": round(float(np.percentile(de_map, 95)), 2),
        "pHashHamming": (int(tele_a["pHash"], 16) ^ int(tele_b["pHash"], 16)).bit_count(),
        "sharpnessDelta": round(tele_b["sharpnessScore"] - tele_a["sharpnessScore"], 2),
        "neuralAvaDelta": round((tele_b["neuralAvaScore"] or 0.0) - (tele_a["neuralAvaScore"] or 0.0), 2) if tele_a["neuralAvaScore"] is not None and tele_b["neuralAvaScore"] is not None else None,
        "maxDiffRoi": max_diff_roi,
        "a": tele_a,
        "b": tele_b,
        "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 1),
    }


def dispatch_request(req: Dict[str, Any]) -> Dict[str, Any]:
    cmd = str(req.get("cmd") or "ping").lower()
    if cmd == "ping":
        tess_cmd, has_vie = get_tesseract()
        clip_st = get_open_clip() if req.get("probeClip") else None
        return {"ok": True, "python": sys.version.split()[0], "studentV14": _get_student_engine() is not None, "rapidOcr": get_rapid_ocr() is not None, "tesseract": bool(tess_cmd), "tesseractVie": bool(has_vie), "openClipDevice": clip_st["device"] if clip_st else None}
    if cmd == "telemetry":
        if isinstance(req.get("paths"), list):
            items: List[Dict[str, Any]] = []
            for p in req["paths"]:
                try:
                    items.append(analyze_single_telemetry(str(p), include_sha256=bool(req.get("includeSha256"))))
                except (OSError, ValueError, RuntimeError) as err:
                    items.append({"ok": False, "path": str(p), "error": str(err)[:180]})
            return {"ok": True, "items": items}
        return analyze_single_telemetry(str(req["path"]), include_sha256=bool(req.get("includeSha256")))
    if cmd == "ocr":
        return run_multilingual_ocr(str(req["path"]), max_blocks=int(req.get("maxBlocks") or 160), prefer_vietnamese=req.get("preferVietnamese") is not False)
    if cmd == "render_view":
        return render_precision_view(req, analyze_single_telemetry)
    if cmd == "semantic_classify":
        return semantic_classify_batch(list(req.get("paths") or []), list(req.get("categories") or []), req.get("telemetryByPath") if isinstance(req.get("telemetryByPath"), dict) else None, analyze_single_telemetry)
    if cmd == "make_clip_thumbs":
        return make_clip_thumbs_b64(list(req.get("paths") or []), size=int(req.get("size") or 160))
    if cmd == "semantic_classify_thumbs":
        return semantic_classify_thumbs_b64(list(req.get("thumbs") or []), list(req.get("categories") or []))
    if cmd == "compare":
        return compare_pair(str(req["pathA"]), str(req["pathB"]))
    raise ValueError(f"Unknown vision-worker command: {cmd}")


def run_worker_loop() -> None:
    real_stdout = sys.stdout
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(real_stdout, "reconfigure"):
        real_stdout.reconfigure(encoding="utf-8", line_buffering=True)
    for raw_line in sys.stdin:
        stripped = raw_line.strip()
        if not stripped:
            continue
        req_id = ""
        try:
            req = json.loads(stripped)
            req_id = str(req.get("id") or "")
            payload = {"id": req_id, "ok": True, "data": dispatch_request(req)}
        except (ValueError, KeyError, TypeError, OSError, RuntimeError) as exc:
            payload = {"id": req_id, "ok": False, "error": str(exc), "trace": traceback.format_exc()[-1200:]}
        real_stdout.write(f"<<<MCP_VISION_DONE:{json.dumps(payload, ensure_ascii=True)}>>>\n")
        real_stdout.flush()


if __name__ == "__main__":
    if "--once" in sys.argv:
        if hasattr(sys.stdin, "reconfigure"):
            sys.stdin.reconfigure(encoding="utf-8")
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8")
        sys.stdout.write(json.dumps(dispatch_request(json.loads(sys.stdin.read())), ensure_ascii=True) + "\n")
    else:
        run_worker_loop()
