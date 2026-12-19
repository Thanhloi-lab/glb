#!/usr/bin/env python3
"""
vision_ocr_views.py — 100%-Res Multilingual (vi+en) OCR, Precision Views & Semantic Scoring
===========================================================================================
Companion module to `vision-worker.py`. Keeps each module under 420 LOC with explicit
context-managed resource lifetimes (`with io.BytesIO()`, `with Image.open()`) and zero
silent exception swallowing.
"""

from __future__ import annotations

import base64
import io
import logging
import math
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

logger = logging.getLogger("vision_ocr_views")

_RAPID_OCR: Any = None
_RAPID_OCR_CHECKED = False
_TESSERACT_CMD: Optional[str] = None
_TESSERACT_HAS_VIE = False
_TESSERACT_CHECKED = False
_OPEN_CLIP_STATE: Optional[Dict[str, Any]] = None
_OPEN_CLIP_CHECKED = False


def get_rapid_ocr() -> Any:
    global _RAPID_OCR, _RAPID_OCR_CHECKED
    if _RAPID_OCR_CHECKED:
        return _RAPID_OCR
    _RAPID_OCR_CHECKED = True
    try:
        from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR  # type: ignore
        _RAPID_OCR = RapidOCR(
            params={
                "Global.log_level": "error",
                "Det.unclip_ratio": 2.0,
                "Rec.lang_type": LangRec.LATIN,
                "Rec.ocr_version": OCRVersion.PPOCRV5,
                "Rec.model_type": ModelType.MOBILE,
            }
        )
    except (ImportError, ValueError, RuntimeError, OSError) as exc:
        logger.debug("RapidOCR Latin init fallback: %s", exc)
        try:
            from rapidocr import RapidOCR  # type: ignore
            _RAPID_OCR = RapidOCR(params={"Global.log_level": "error"})
        except (ImportError, ValueError, RuntimeError, OSError) as fallback_exc:
            logger.debug("RapidOCR unavailable: %s", fallback_exc)
            _RAPID_OCR = None
    return _RAPID_OCR


def get_tesseract() -> Tuple[Optional[str], bool]:
    global _TESSERACT_CMD, _TESSERACT_HAS_VIE, _TESSERACT_CHECKED
    if _TESSERACT_CHECKED:
        return _TESSERACT_CMD, _TESSERACT_HAS_VIE
    _TESSERACT_CHECKED = True
    candidates = [
        shutil.which("tesseract"),
        os.path.expanduser("~/AppData/Local/Programs/Tesseract-OCR/tesseract.exe"),
        "C:/Program Files/Tesseract-OCR/tesseract.exe",
        "C:/Program Files (x86)/Tesseract-OCR/tesseract.exe",
    ]
    for cand in candidates:
        if cand and os.path.isfile(cand):
            try:
                import pytesseract  # type: ignore
                pytesseract.pytesseract.tesseract_cmd = cand
                out = subprocess.check_output([cand, "--list-langs"], text=True, timeout=4, stderr=subprocess.STDOUT)
                langs = {ln.strip().lower() for ln in out.splitlines()}
                _TESSERACT_CMD = cand
                _TESSERACT_HAS_VIE = "vie" in langs
                break
            except (ImportError, OSError, subprocess.SubprocessError) as exc:
                logger.debug("Tesseract candidate %s rejected: %s", cand, exc)
    return _TESSERACT_CMD, _TESSERACT_HAS_VIE


def get_open_clip() -> Optional[Dict[str, Any]]:
    global _OPEN_CLIP_STATE, _OPEN_CLIP_CHECKED
    if _OPEN_CLIP_CHECKED:
        return _OPEN_CLIP_STATE
    _OPEN_CLIP_CHECKED = True
    try:
        import open_clip  # type: ignore
        import torch  # type: ignore
        device = "cuda:0" if torch.cuda.is_available() else "cpu"
        model, _, preprocess = open_clip.create_model_and_transforms("ViT-B-32", pretrained="laion2b_s34b_b79k", device=device)
        model.eval()
        tokenizer = open_clip.get_tokenizer("ViT-B-32")
        _OPEN_CLIP_STATE = {"model": model, "preprocess": preprocess, "tokenizer": tokenizer, "device": device, "torch": torch}
    except (ImportError, RuntimeError, OSError) as exc:
        logger.debug("open_clip unavailable: %s", exc)
        _OPEN_CLIP_STATE = None
    return _OPEN_CLIP_STATE


def _load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    names = ["arialbd.ttf", "segoeuib.ttf", "arial.ttf", "segoeui.ttf"] if bold else ["arial.ttf", "segoeui.ttf"]
    for name in names:
        fp = os.path.join(os.environ.get("WINDIR", "C:/Windows"), "Fonts", name)
        if os.path.isfile(fp):
            try:
                return ImageFont.truetype(fp, size)
            except OSError as exc:
                logger.debug("Font %s load skipped: %s", fp, exc)
    return ImageFont.load_default()


def _box_iou(a: Tuple[int, int, int, int], b: Tuple[int, int, int, int]) -> float:
    ix0, iy0 = max(a[0], b[0]), max(a[1], b[1])
    ix1, iy1 = min(a[2], b[2]), min(a[3], b[3])
    inter = float(max(0, ix1 - ix0) * max(0, iy1 - iy0))
    if inter <= 0.0:
        return 0.0
    area_a = float(max(1, (a[2] - a[0]) * (a[3] - a[1])))
    area_b = float(max(1, (b[2] - b[0]) * (b[3] - b[1])))
    if inter / min(area_a, area_b) >= 0.78:
        return 0.9
    return inter / (area_a + area_b - inter + 1e-6)


def _merge_nearby_rects(rects: List[Tuple[int, int, int, int]], gap: int, max_w: int, max_h: int) -> List[Tuple[int, int, int, int]]:
    merged = list(rects)
    changed = True
    while changed:
        changed = False
        out: List[Tuple[int, int, int, int]] = []
        used = [False] * len(merged)
        for i, cur in enumerate(merged):
            if used[i]:
                continue
            ax0, ay0, ax1, ay1 = cur
            for j in range(i + 1, len(merged)):
                if used[j]:
                    continue
                bx0, by0, bx1, by1 = merged[j]
                if not (bx0 > ax1 + gap or ax0 > bx1 + gap or by0 > ay1 + gap or ay0 > by1 + gap):
                    nx0, ny0, nx1, ny1 = min(ax0, bx0), min(ay0, by0), max(ax1, bx1), max(ay1, by1)
                    if (nx1 - nx0) <= max_w and (ny1 - ny0) <= max_h:
                        ax0, ay0, ax1, ay1 = nx0, ny0, nx1, ny1
                        used[j] = True
                        changed = True
            out.append((ax0, ay0, ax1, ay1))
        merged = out
    return merged


def _extract_text_candidate_patches(rgb: np.ndarray) -> List[Tuple[int, int, int, int, np.ndarray]]:
    orig_h, orig_w = rgb.shape[:2]
    if max(orig_w, orig_h) <= 1500:
        return [(0, 0, orig_w, orig_h, rgb)]
    sc = 0.5 if max(orig_w, orig_h) >= 2400 else 1.0
    sw, sh = max(32, int(round(orig_w * sc))), max(32, int(round(orig_h * sc)))
    small_gray = cv2.cvtColor(cv2.resize(rgb, (sw, sh), interpolation=cv2.INTER_AREA) if sc < 1.0 else rgb, cv2.COLOR_RGB2GRAY)
    gx = np.abs(cv2.Sobel(small_gray, cv2.CV_16S, 1, 0, ksize=3))
    gy = np.abs(cv2.Sobel(small_gray, cv2.CV_16S, 0, 1, ksize=3))
    stroke_mask = ((gx > 36) & (gy > 28)).astype(np.uint8) * 255
    closed = cv2.morphologyEx(stroke_mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (140, 44)))
    dilated = cv2.dilate(closed, cv2.getStructuringElement(cv2.MORPH_RECT, (48, 28)), iterations=1)

    active_frac = float(np.mean(dilated > 0))
    patches: List[Tuple[int, int, int, int, np.ndarray]] = []
    if 0.00005 <= active_frac <= 0.55:
        num_lbl, _, stats, _ = cv2.connectedComponentsWithStats(dilated, connectivity=8)
        raw_boxes: List[Tuple[int, int, int, int]] = []
        for idx_c in range(1, num_lbl):
            cx, cy, cw, ch, area = [int(v) for v in stats[idx_c]]
            if area < 60 or cw < 12 or ch < 8:
                continue
            pad = 56
            x0, y0 = max(0, int(round(cx / sc)) - pad), max(0, int(round(cy / sc)) - pad)
            x1, y1 = min(orig_w, int(round((cx + cw) / sc)) + pad), min(orig_h, int(round((cy + ch) / sc)) + pad)
            if (x1 - x0) < 640:
                x0 = max(0, min(orig_w - 640, (x0 + x1) // 2 - 320))
                x1 = min(orig_w, x0 + 640)
            if (y1 - y0) < 320:
                y0 = max(0, min(orig_h - 320, (y0 + y1) // 2 - 160))
                y1 = min(orig_h, y0 + 320)
            raw_boxes.append((x0, y0, x1, y1))

        for (bx0, by0, bx1, by1) in _merge_nearby_rects(raw_boxes, gap=220, max_w=1450, max_h=1450)[:6]:
            if max(bx1 - bx0, by1 - by0) <= 1500:
                patches.append((bx0, by0, bx1, by1, rgb[by0:by1, bx0:bx1]))
            else:
                t_max, t_step = 1350, 1090
                for yy in range(by0, by1, t_step):
                    yy1 = min(by1, yy + t_max)
                    for xx in range(bx0, bx1, t_step):
                        xx1 = min(bx1, xx + t_max)
                        if (xx1 - xx) >= 120 and (yy1 - yy) >= 80:
                            patches.append((xx, yy, xx1, yy1, rgb[yy:yy1, xx:xx1]))
        if patches:
            return patches[:6]

    max_tile = max(1400, (max(orig_w, orig_h) + 1) // 2 + 160)
    step = max(400, max_tile - 260)
    for y0 in list(range(0, orig_h, step))[:3]:
        y1 = min(orig_h, y0 + max_tile)
        for x0 in list(range(0, orig_w, step))[:3]:
            x1 = min(orig_w, x0 + max_tile)
            sx0, sy0 = int(x0 * sc), int(y0 * sc)
            sx1, sy1 = max(sx0 + 1, int(x1 * sc)), max(sy0 + 1, int(y1 * sc))
            if (x1 - x0) >= 120 and (y1 - y0) >= 80 and float(np.mean(dilated[sy0:sy1, sx0:sx1] > 0)) >= 0.0002:
                patches.append((x0, y0, x1, y1, rgb[y0:y1, x0:x1]))
    return patches[:6] if patches else [(0, 0, orig_w, orig_h, rgb)]


def _upgrade_vietnamese_strip(rgb: np.ndarray, kept: List[Dict[str, Any]], orig_w: int, orig_h: int) -> bool:
    import pytesseract  # type: ignore
    band_h = 72
    strip_crops: List[Tuple[int, Image.Image]] = []
    max_w = 240
    for idx_k, item in enumerate(kept[: min(len(kept), 40)]):
        x0, y0, x1, y1 = item["rect"]
        bh = max(1, y1 - y0)
        pad_y, pad_x = max(4, min(14, int(round(bh * 0.25)))), max(4, min(14, int(round(bh * 0.20))))
        crop = rgb[max(0, y0 - pad_y) : min(orig_h, y1 + pad_y), max(0, x0 - pad_x) : min(orig_w, x1 + pad_x)]
        if crop.size == 0:
            continue
        ch, cw = crop.shape[:2]
        crop_pil = Image.fromarray(crop)
        if ch != 44:
            resized = crop_pil.resize((max(16, min(2200, int(round(cw * (44.0 / max(ch, 1)))))), 44), Image.Resampling.LANCZOS)
            crop_pil.close()
            crop_pil = resized
        max_w = max(max_w, crop_pil.width + 48)
        strip_crops.append((idx_k, crop_pil))
    if not strip_crops:
        return False

    strip_im = Image.new("RGB", (max_w, len(strip_crops) * band_h + 24), (255, 255, 255))
    try:
        slot_to_idx: Dict[int, int] = {}
        for slot_i, (orig_idx, cp) in enumerate(strip_crops):
            slot_to_idx[slot_i] = orig_idx
            strip_im.paste(cp, (20, slot_i * band_h + 14))
            cp.close()
        data = pytesseract.image_to_data(strip_im, lang="vie+eng", config="--psm 6", output_type=pytesseract.Output.DICT)
        words_by_slot: Dict[int, List[Tuple[int, str]]] = {}
        for ti, raw_tok in enumerate(data.get("text") or []):
            w_txt = str(raw_tok or "").strip()
            if not w_txt:
                continue
            cy_tok = int(data["top"][ti]) + int(data["height"][ti]) // 2
            slot = max(0, min(len(strip_crops) - 1, cy_tok // band_h))
            words_by_slot.setdefault(slot, []).append((int(data["left"][ti]), w_txt))
        upgraded = False
        for slot_i, pairs in words_by_slot.items():
            pairs.sort(key=lambda z: z[0])
            joined = re.sub(r"^[|¦]+\s*|\s*[|¦]+$", "", " ".join(w for _, w in pairs)).strip()
            orig_idx = slot_to_idx[slot_i]
            if joined and len(joined) >= max(1, int(len(kept[orig_idx]["text"]) * 0.55)):
                kept[orig_idx]["text"] = joined
                upgraded = True
        return upgraded
    except (OSError, RuntimeError, ValueError) as exc:
        logger.debug("Tesseract strip recognition failed: %s", exc)
        return False
    finally:
        strip_im.close()


def run_multilingual_ocr(path_str: str, max_blocks: int = 160, prefer_vietnamese: bool = True) -> Dict[str, Any]:
    t0 = time.perf_counter()
    with Image.open(path_str) as raw_im:
        transposed = ImageOps.exif_transpose(raw_im)
        rgb_im = transposed.convert("RGB")
        orig_w, orig_h = rgb_im.size
        rgb = np.asarray(rgb_im, dtype=np.uint8)
        rgb_im.close()

    rapid = get_rapid_ocr()
    tess_cmd, has_vie = get_tesseract()
    raw_items: List[Dict[str, Any]] = []
    engine_used = "none"

    if rapid is not None:
        engine_used = "rapidocr_onnx"
        for ox, oy, tx1, ty1, patch in _extract_text_candidate_patches(rgb):
            try:
                res = rapid(patch)
                boxes, txts, scores = getattr(res, "boxes", None), getattr(res, "txts", None), getattr(res, "scores", None)
                if boxes is None or txts is None:
                    continue
                pw, ph = tx1 - ox, ty1 - oy
                for pts, txt, sc in zip(boxes, txts, scores or [0.85] * len(txts)):
                    t_clean = str(txt or "").strip()
                    if not t_clean:
                        continue
                    pts_arr = np.asarray(pts, dtype=np.float32)
                    lx0, ly0 = int(math.floor(float(pts_arr[:, 0].min()))), int(math.floor(float(pts_arr[:, 1].min())))
                    lx1, ly1 = int(math.ceil(float(pts_arr[:, 0].max()))), int(math.ceil(float(pts_arr[:, 1].max())))
                    touches_seam = (ox > 0 and lx0 <= 6) or (tx1 < orig_w and lx1 >= pw - 6) or (oy > 0 and ly0 <= 6) or (ty1 < orig_h and ly1 >= ph - 6)
                    x0, y0, x1, y1 = max(0, lx0 + ox), max(0, ly0 + oy), min(orig_w, lx1 + ox), min(orig_h, ly1 + oy)
                    if (x1 - x0) >= 6 and (y1 - y0) >= 6:
                        raw_items.append({"rect": (x0, y0, x1, y1), "text": t_clean, "conf": float(sc), "at_seam": touches_seam})
            except (RuntimeError, ValueError, OSError) as exc:
                logger.debug("RapidOCR tile inference error: %s", exc)

    raw_items.sort(key=lambda d: (1 if d.get("at_seam") else 0, -(d["rect"][2] - d["rect"][0]) if d["conf"] >= 0.7 else 0, -d["conf"]))
    kept: List[Dict[str, Any]] = []
    for cand in raw_items:
        if not any(_box_iou(cand["rect"], ex["rect"]) > 0.52 for ex in kept):
            kept.append(cand)
            if len(kept) >= max_blocks:
                break

    kept.sort(key=lambda d: (d["rect"][1] // max(14, int((d["rect"][3] - d["rect"][1]) * 0.65)), d["rect"][0]))
    if prefer_vietnamese and tess_cmd and has_vie and kept:
        if _upgrade_vietnamese_strip(rgb, kept, orig_w, orig_h):
            engine_used = "rapidocr_onnx+tesseract_vie_eng"

    blocks = [
        {
            "text": b["text"],
            "confidence": round(float(b["conf"]), 4),
            "boxPx": [b["rect"][0], b["rect"][1], b["rect"][2] - b["rect"][0], b["rect"][3] - b["rect"][1]],
            "boxNorm": {
                "x": round(b["rect"][0] / max(orig_w, 1), 4),
                "y": round(b["rect"][1] / max(orig_h, 1), 4),
                "w": round((b["rect"][2] - b["rect"][0]) / max(orig_w, 1), 4),
                "h": round((b["rect"][3] - b["rect"][1]) / max(orig_h, 1), 4),
            },
        }
        for b in kept
    ]

    auto_rois: List[Dict[str, Any]] = []
    if blocks:
        ux0 = max(0, min(b["boxPx"][0] for b in blocks) - 16)
        uy0 = max(0, min(b["boxPx"][1] for b in blocks) - 16)
        ux1 = min(orig_w, max(b["boxPx"][0] + b["boxPx"][2] for b in blocks) + 16)
        uy1 = min(orig_h, max(b["boxPx"][1] + b["boxPx"][3] for b in blocks) + 16)
        auto_rois.append({"kind": "all_text_bounds", "crop": {"x": round(ux0 / max(orig_w, 1), 4), "y": round(uy0 / max(orig_h, 1), 4), "w": round(max(16, ux1 - ux0) / max(orig_w, 1), 4), "h": round(max(16, uy1 - uy0) / max(orig_h, 1), 4)}})
        for idx_s, sb in enumerate(sorted(blocks, key=lambda z: z["boxPx"][3])[:2]):
            bx, by, bw_px, bh_px = sb["boxPx"]
            pad = max(24, bh_px * 2)
            rx0, ry0, rx1, ry1 = max(0, bx - pad), max(0, by - pad), min(orig_w, bx + bw_px + pad), min(orig_h, by + bh_px + pad)
            auto_rois.append({"kind": f"fine_text_roi_{idx_s + 1}", "sample": sb["text"][:48], "crop": {"x": round(rx0 / max(orig_w, 1), 4), "y": round(ry0 / max(orig_h, 1), 4), "w": round(max(16, rx1 - rx0) / max(orig_w, 1), 4), "h": round(max(16, ry1 - ry0) / max(orig_h, 1), 4)}})

    full_text = "\n".join(b["text"] for b in blocks)
    return {
        "ok": True,
        "engine": engine_used,
        "width": orig_w,
        "height": orig_h,
        "lineCount": len(blocks),
        "charCount": len(full_text),
        "avgConfidence": round(sum(b["confidence"] for b in blocks) / len(blocks), 4) if blocks else 0.0,
        "fullText": full_text,
        "blocks": blocks,
        "autoRois": auto_rois,
        "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 1),
    }


def _encode_sharp_webp(im: Image.Image, max_bytes: int = 36000, prefer_lossless_small: bool = True) -> Tuple[bytes, str, Tuple[int, int]]:
    if prefer_lossless_small and im.width * im.height <= 420_000:
        with io.BytesIO() as bio:
            im.save(bio, format="WEBP", lossless=True, quality=90, method=4)
            if bio.tell() <= max_bytes:
                return bio.getvalue(), "image/webp", im.size
    best_raw = b""
    best_size = im.size
    for q in (92, 86, 80, 74, 66, 58):
        with io.BytesIO() as bio:
            im.save(bio, format="WEBP", quality=q, method=4)
            best_raw = bio.getvalue()
            best_size = im.size
            if len(best_raw) <= max_bytes:
                return best_raw, "image/webp", best_size
    for sc, q in ((0.84, 76), (0.70, 70), (0.56, 64)):
        sub = im.resize((max(48, int(round(im.width * sc))), max(48, int(round(im.height * sc)))), Image.Resampling.LANCZOS)
        try:
            with io.BytesIO() as bio:
                sub.save(bio, format="WEBP", quality=q, method=4)
                best_raw = bio.getvalue()
                best_size = sub.size
            if len(best_raw) <= max_bytes:
                break
        finally:
            sub.close()
    return best_raw, "image/webp", best_size


def render_precision_view(req: Dict[str, Any], telemetry_fn: Callable[[str, bool], Dict[str, Any]]) -> Dict[str, Any]:
    t0 = time.perf_counter()
    mode = str(req.get("viewMode") or "overview").lower()
    max_bytes = int(req.get("maxBytes") or (46000 if mode == "contact_sheet" else 36000))

    if mode == "contact_sheet":
        paths: List[str] = list(req.get("paths") or [])
        grid_str = str(req.get("grid") or ("4x4" if len(paths) <= 16 else "5x5")).lower()
        cols, rows = (2, 2) if grid_str == "2x2" else (3, 3) if grid_str == "3x3" else (5, 5) if grid_str == "5x5" else (4, 4)
        selected = paths[: cols * rows]
        cell_w, cell_h, pad = (340, 260, 12) if cols <= 3 else ((280, 216, 12) if cols == 4 else (236, 184, 12))
        board = Image.new("RGB", (cols * cell_w + (cols + 1) * pad, rows * cell_h + (rows + 1) * pad + 36), (18, 22, 31))
        try:
            draw = ImageDraw.Draw(board)
            font_hdr, font_badge, font_sub = _load_font(15, True), _load_font(13, True), _load_font(11, False)
            draw.text((pad, 9), str(req.get("title") or f"Contact Sheet ({len(selected)}/{len(paths)})")[:110], fill=(241, 245, 249), font=font_hdr)
            items_meta: List[Dict[str, Any]] = []
            seen_phashes: Dict[str, int] = {}
            for idx, p_str in enumerate(selected):
                r_idx, c_idx = divmod(idx, cols)
                x0, y0 = pad + c_idx * (cell_w + pad), 36 + pad + r_idx * (cell_h + pad)
                draw.rectangle([x0, y0, x0 + cell_w, y0 + cell_h], fill=(28, 34, 48), outline=(71, 85, 105), width=1)
                label_num = f"#{idx + 1:02d}"
                rel_label = str((req.get("labels") or {}).get(p_str) or Path(p_str).name)
                try:
                    tele = telemetry_fn(p_str, False)
                    ph = tele["pHash"]
                    dup_of = next((prev_i for prev_ph, prev_i in seen_phashes.items() if (int(ph, 16) ^ int(prev_ph, 16)).bit_count() <= 5), None)
                    if dup_of is None:
                        seen_phashes[ph] = idx + 1
                    with Image.open(p_str) as raw_im:
                        im = ImageOps.exif_transpose(raw_im).convert("RGB")
                        try:
                            avail_w, avail_h = cell_w - 8, cell_h - 30
                            sc = min(avail_w / max(im.width, 1), avail_h / max(im.height, 1))
                            tw, th = max(1, int(round(im.width * sc))), max(1, int(round(im.height * sc)))
                            thumb = im.resize((tw, th), Image.Resampling.LANCZOS if sc >= 0.3 else Image.Resampling.BOX)
                            board.paste(thumb, (x0 + (cell_w - tw) // 2, y0 + 4 + (avail_h - th) // 2))
                            thumb.close()
                        finally:
                            im.close()
                    draw.rectangle([x0 + 4, y0 + 4, x0 + 42, y0 + 24], fill=(0, 0, 0), outline=(255, 255, 255), width=1)
                    draw.text((x0 + 8, y0 + 6), label_num, fill=(255, 255, 255), font=font_badge)
                    flags = list(tele.get("qualityFlags") or []) + ([f"DUP_OF_#{dup_of:02d}"] if dup_of else [])
                    if flags:
                        tag = "BLUR" if any("BLUR" in f or "FOCUS" in f for f in flags) else ("DUP" if dup_of else flags[0][:6])
                        draw.rectangle([x0 + cell_w - 50, y0 + 4, x0 + cell_w - 4, y0 + 24], fill=(255, 255, 255), outline=(0, 0, 0), width=1)
                        draw.text((x0 + cell_w - 46, y0 + 6), tag, fill=(0, 0, 0), font=font_sub)
                    draw.text((x0 + 6, y0 + cell_h - 20), f"{rel_label[:22]} ({tele['width']}x{tele['height']})", fill=(226, 232, 240), font=font_sub)
                    items_meta.append({"index": idx + 1, "badge": label_num, "label": rel_label, "path": p_str, "width": tele["width"], "height": tele["height"], "pHash": ph, "sharpnessScore": tele["sharpnessScore"], "neuralAvaScore": tele["neuralAvaScore"], "contentTypeHint": tele["contentTypeHint"], "qualityFlags": flags})
                except (OSError, ValueError, RuntimeError) as err:
                    draw.text((x0 + 8, y0 + cell_h // 2 - 8), f"{label_num} ERROR", fill=(248, 113, 113), font=font_badge)
                    items_meta.append({"index": idx + 1, "badge": label_num, "label": rel_label, "path": p_str, "error": str(err)[:120]})
            out_path = req.get("outPath")
            if out_path:
                os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
                board.save(out_path, format="WEBP", quality=88, method=4)
            raw_bytes, mime, out_sz = _encode_sharp_webp(board, max_bytes=max_bytes, prefer_lossless_small=False)
            return {"ok": True, "viewMode": "contact_sheet", "grid": f"{cols}x{rows}", "mime": mime, "width": out_sz[0], "height": out_sz[1], "totalInputPaths": len(paths), "renderedCount": len(selected), "hasMore": len(paths) > len(selected), "outPath": out_path, "items": items_meta, "b64": base64.b64encode(raw_bytes).decode("ascii"), "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 1)}
        finally:
            board.close()

    with Image.open(str(req["path"])) as raw_im:
        im = ImageOps.exif_transpose(raw_im)
        if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
            rgba = im.convert("RGBA")
            work = Image.new("RGB", rgba.size, (255, 255, 255))
            work.paste(rgba, mask=rgba.getchannel("A"))
            rgba.close()
        else:
            work = im.convert("RGB")
    try:
        orig_w, orig_h = work.size
        if mode == "roi":
            cs = req.get("crop") or {}
            cx, cy, cw, ch = float(cs.get("x", 0.0)), float(cs.get("y", 0.0)), float(cs.get("w", 0.5)), float(cs.get("h", 0.5))
            is_px = str(cs.get("unit") or "norm").lower() == "px" or cx > 1.0 or cy > 1.0 or cw > 1.0 or ch > 1.0
            x0 = max(0, min(orig_w - 1, int(round(cx if is_px else cx * orig_w))))
            y0 = max(0, min(orig_h - 1, int(round(cy if is_px else cy * orig_h))))
            x1 = max(x0 + 1, min(orig_w, int(round((cx + cw) if is_px else (cx + cw) * orig_w))))
            y1 = max(y0 + 1, min(orig_h, int(round((cy + ch) if is_px else (cy + ch) * orig_h))))
            roi_im = work.crop((x0, y0, x1, y1))
            try:
                raw_w, raw_h = roi_im.size
                max_cd = int(req.get("maxDim") or 2048)
                if max(raw_w, raw_h) > max_cd:
                    sc = float(max_cd) / max(raw_w, raw_h)
                    resized = roi_im.resize((max(1, int(round(raw_w * sc))), max(1, int(round(raw_h * sc)))), Image.Resampling.LANCZOS)
                    roi_im.close()
                    roi_im = resized
                raw_bytes, mime, out_sz = _encode_sharp_webp(roi_im, max_bytes=max_bytes, prefer_lossless_small=True)
                return {"ok": True, "viewMode": "roi", "mime": mime, "origWidth": orig_w, "origHeight": orig_h, "cropRectPx": {"x": x0, "y": y0, "w": raw_w, "h": raw_h}, "cropRectNorm": {"x": round(x0 / max(orig_w, 1), 4), "y": round(y0 / max(orig_h, 1), 4), "w": round(raw_w / max(orig_w, 1), 4), "h": round(raw_h / max(orig_h, 1), 4)}, "width": out_sz[0], "height": out_sz[1], "effectiveScale": round(out_sz[0] / max(raw_w, 1), 4), "b64": base64.b64encode(raw_bytes).decode("ascii"), "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 1)}
            finally:
                roi_im.close()

        if mode == "tiles":
            cols, rows = (3, 3) if str(req.get("grid") or "2x2").lower() == "3x3" else (2, 2)
            ov = float(req.get("overlapRatio") if req.get("overlapRatio") is not None else 0.06)
            t_idx = int(req.get("tileIndex") if req.get("tileIndex") is not None else 0)
            btw, bth = orig_w / float(cols), orig_h / float(rows)
            px_ov, py_ov = btw * ov, bth * ov
            tiles_meta: List[Dict[str, Any]] = []
            out_dir = req.get("outDir")
            if out_dir:
                os.makedirs(out_dir, exist_ok=True)
            sel_b64, sel_mime, sel_sz = "", "image/webp", (0, 0)
            for idx_t in range(cols * rows):
                r_i, c_i = divmod(idx_t, cols)
                x0 = max(0, int(round(c_i * btw - (px_ov if c_i > 0 else 0))))
                y0 = max(0, int(round(r_i * bth - (py_ov if r_i > 0 else 0))))
                x1 = min(orig_w, int(round((c_i + 1) * btw + (px_ov if c_i < cols - 1 else 0))))
                y1 = min(orig_h, int(round((r_i + 1) * bth + (py_ov if r_i < rows - 1 else 0))))
                tm: Dict[str, Any] = {"tileIndex": idx_t, "row": r_i, "col": c_i, "cropRectPx": {"x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0}, "cropRectNorm": {"x": round(x0 / max(orig_w, 1), 4), "y": round(y0 / max(orig_h, 1), 4), "w": round((x1 - x0) / max(orig_w, 1), 4), "h": round((y1 - y0) / max(orig_h, 1), 4)}}
                if idx_t == t_idx or out_dir:
                    tc = work.crop((x0, y0, x1, y1))
                    try:
                        raw_b, m_t, sz_t = _encode_sharp_webp(tc, max_bytes=max_bytes, prefer_lossless_small=True)
                    finally:
                        tc.close()
                    if out_dir:
                        tp = os.path.join(out_dir, f"tile_{idx_t}_{r_i}x{c_i}.webp")
                        with open(tp, "wb") as f:
                            f.write(raw_b)
                        tm["savedPath"] = tp
                    if idx_t == t_idx:
                        sel_b64, sel_mime, sel_sz = base64.b64encode(raw_b).decode("ascii"), m_t, sz_t
                tiles_meta.append(tm)
            return {"ok": True, "viewMode": "tiles", "grid": f"{cols}x{rows}", "overlapRatio": ov, "selectedTileIndex": t_idx, "tileCount": cols * rows, "origWidth": orig_w, "origHeight": orig_h, "width": sel_sz[0], "height": sel_sz[1], "mime": sel_mime, "tiles": tiles_meta, "b64": sel_b64, "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 1)}

        max_dim = int(req.get("maxDim") or 1600)
        ov_im = work.resize((max(1, int(round(orig_w * (float(max_dim) / max(orig_w, orig_h))))), max(1, int(round(orig_h * (float(max_dim) / max(orig_w, orig_h)))))), Image.Resampling.LANCZOS) if max(orig_w, orig_h) > max_dim else work.copy()
        try:
            raw_bytes, mime, out_sz = _encode_sharp_webp(ov_im, max_bytes=max_bytes, prefer_lossless_small=False)
            return {"ok": True, "viewMode": "overview", "mime": mime, "origWidth": orig_w, "origHeight": orig_h, "width": out_sz[0], "height": out_sz[1], "effectiveScale": round(out_sz[0] / max(orig_w, 1), 4), "b64": base64.b64encode(raw_bytes).decode("ascii"), "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 1)}
        finally:
            ov_im.close()
    finally:
        work.close()


def make_clip_thumbs_b64(paths: List[str], size: int = 160) -> Dict[str, Any]:
    items: List[Dict[str, Any]] = []
    for p in paths:
        try:
            with Image.open(p) as raw_im:
                im = ImageOps.exif_transpose(raw_im).convert("RGB")
                try:
                    im.thumbnail((size, size), Image.Resampling.BILINEAR)
                    with io.BytesIO() as bio:
                        im.save(bio, format="WEBP", quality=76, method=2)
                        items.append({"path": p, "b64": base64.b64encode(bio.getvalue()).decode("ascii")})
                finally:
                    im.close()
        except (OSError, ValueError) as err:
            items.append({"path": p, "error": str(err)[:120]})
    return {"ok": True, "items": items}


def _score_open_clip_tensors(clip_state: Dict[str, Any], pil_loader: Callable[[Any], Tuple[str, Image.Image]], entries: List[Any], clean_cats: List[str], engine_tag: str) -> List[Dict[str, Any]]:
    torch, model, preprocess, tokenizer, device = clip_state["torch"], clip_state["model"], clip_state["preprocess"], clip_state["tokenizer"], clip_state["device"]
    results: List[Dict[str, Any]] = []
    with torch.no_grad():
        txt_feat = model.encode_text(tokenizer([f"a photo or image of {c.replace('_', ' ')}" for c in clean_cats]).to(device))
        txt_feat = txt_feat / txt_feat.norm(dim=-1, keepdim=True)
        for i in range(0, len(entries), 16):
            imgs, valid_paths = [], []
            for entry in entries[i : i + 16]:
                p_label = ""
                try:
                    p_label, pil_im = pil_loader(entry)
                    try:
                        imgs.append(preprocess(pil_im))
                        valid_paths.append(p_label)
                    finally:
                        pil_im.close()
                except (OSError, ValueError) as err:
                    results.append({"path": p_label, "error": str(err)[:120], "borderline": False})
            if not imgs:
                continue
            img_feat = model.encode_image(torch.stack(imgs).to(device))
            img_feat = img_feat / img_feat.norm(dim=-1, keepdim=True)
            logits = (100.0 * img_feat @ txt_feat.T).softmax(dim=-1).cpu().numpy()
            for p_str, probs in zip(valid_paths, logits):
                order = np.argsort(-probs)
                top1, top2 = int(order[0]), int(order[1]) if len(order) > 1 else int(order[0])
                conf, margin = float(probs[top1]), float(probs[top1] - probs[top2]) if len(order) > 1 else float(probs[top1])
                results.append({"path": p_str, "engine": engine_tag, "category": clean_cats[top1], "confidence": round(conf, 4), "top2Margin": round(margin, 4), "runnerUp": clean_cats[top2] if len(order) > 1 else None, "scores": {clean_cats[j]: round(float(probs[j]), 4) for j in order[:4]}, "borderline": bool(conf < 0.72 or margin < 0.12)})
    return results


def semantic_classify_thumbs_b64(thumbs: List[Dict[str, Any]], categories: List[str]) -> Dict[str, Any]:
    t0 = time.perf_counter()
    clean_cats = [str(c).strip() for c in categories if str(c).strip()]
    clip_state = get_open_clip()
    if clip_state is None or len(clean_cats) < 2:
        return {"ok": False, "error": "open_clip_unavailable"}

    def _load_thumb(item: Dict[str, Any]) -> Tuple[str, Image.Image]:
        p = str(item.get("path") or "")
        with io.BytesIO(base64.b64decode(str(item["b64"]))) as bio:
            with Image.open(bio) as im:
                return p, im.convert("RGB")

    tag = f"peer_open_clip_{clip_state['device']}"
    items = _score_open_clip_tensors(clip_state, _load_thumb, [t for t in thumbs if t.get("b64")], clean_cats, tag)
    return {"ok": True, "engine": tag, "items": items, "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 1)}


def semantic_classify_batch(paths: List[str], categories: List[str], tele_by_path: Optional[Dict[str, Any]], telemetry_fn: Callable[[str, bool], Dict[str, Any]]) -> Dict[str, Any]:
    t0 = time.perf_counter()
    clean_cats = [str(c).strip() for c in categories if str(c).strip()] or ["documents_receipts", "ui_screenshots", "diagrams_charts", "portraits_people", "photos_scenes", "design_assets"]
    clip_state = get_open_clip()
    if clip_state is not None and paths:
        def _load_file(p_str: str) -> Tuple[str, Image.Image]:
            with Image.open(p_str) as im:
                return p_str, ImageOps.exif_transpose(im).convert("RGB")

        tag = f"open_clip_{clip_state['device']}"
        items = _score_open_clip_tensors(clip_state, _load_file, paths, clean_cats, tag)
        return {"ok": True, "engine": tag, "items": items, "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 1)}

    kw_rules = {
        "document": ("receipt", "invoice", "bill", "hoa don", "vat", "gtgt", "payment", "document", "doc", "text", "slide", "paper", "pdf", "note", "tai lieu"),
        "ui": ("ui", "screenshot", "screen", "app", "web", "interface", "giao dien"),
        "diagram": ("diagram", "chart", "plot", "graph", "schema", "architecture", "bieu do"),
        "portrait": ("portrait", "people", "person", "face", "selfie", "family", "chan dung"),
        "asset": ("icon", "logo", "asset", "sprite", "transparent", "vector", "design"),
        "photo": ("photo", "landscape", "travel", "scene", "nature", "camera", "anh chup"),
    }
    tele_map = tele_by_path or {}
    results: List[Dict[str, Any]] = []
    for p in paths:
        try:
            tele = tele_map.get(p) or telemetry_fn(p, False)
            ct = str(tele.get("contentTypeHint") or "photo_natural")
            raw_scores: Dict[str, float] = {}
            for cat in clean_cats:
                cl = cat.lower().replace("-", " ").replace("_", " ")
                sc = 0.18
                if ct == "document_text" and any(w in cl for w in kw_rules["document"]):
                    sc += 0.62
                elif ct == "ui_screenshot" and any(w in cl for w in kw_rules["ui"]):
                    sc += 0.64
                elif ct == "diagram_chart" and any(w in cl for w in kw_rules["diagram"] + kw_rules["document"]):
                    sc += 0.60
                elif ct == "transparent_asset" and any(w in cl for w in kw_rules["asset"]):
                    sc += 0.68
                elif ct == "portrait_people" and any(w in cl for w in kw_rules["portrait"]):
                    sc += 0.44
                elif ct == "photo_natural" and any(w in cl for w in kw_rules["photo"]):
                    sc += 0.32
                raw_scores[cat] = sc
            vals = np.array([raw_scores[c] for c in clean_cats], dtype=np.float64)
            exps = np.exp((vals - vals.max()) * 3.1)
            probs = exps / (exps.sum() + 1e-9)
            order = np.argsort(-probs)
            top1, top2 = int(order[0]), int(order[1]) if len(order) > 1 else int(order[0])
            conf, margin = float(probs[top1]), float(probs[top1] - probs[top2]) if len(order) > 1 else float(probs[top1])
            results.append({"path": p, "engine": "optical_heuristic_v14", "category": clean_cats[top1], "confidence": round(conf, 4), "top2Margin": round(margin, 4), "runnerUp": clean_cats[top2] if len(order) > 1 else None, "scores": {clean_cats[j]: round(float(probs[j]), 4) for j in order[:4]}, "borderline": bool(conf < 0.72 or margin < 0.14)})
        except (OSError, ValueError, RuntimeError) as err:
            results.append({"path": p, "error": str(err)[:120], "borderline": False})
    return {"ok": True, "engine": "optical_heuristic_v14", "items": results, "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 1)}
