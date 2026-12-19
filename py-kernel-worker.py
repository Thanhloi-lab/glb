"""Warm persistent Python & Headless Blender JSONL IPC kernel worker for Computer MCP v7.0."""
import ast
import code
import contextlib
import io
import json
import sys
import traceback


def run_kernel_loop() -> None:
    namespace = {"__name__": "__main__"}
    # Execute inside a dedicated InteractiveInterpreter backed by persistent globals
    runner = code.InteractiveInterpreter(namespace)
    real_stdout = sys.stdout
    try:
        real_stdout.reconfigure(encoding="utf-8", line_buffering=True)
    except Exception:
        pass

    while True:
        raw_line = sys.stdin.readline()
        if not raw_line:
            break
        stripped = raw_line.strip()
        if not stripped:
            continue
        try:
            req = json.loads(stripped)
        except Exception as parse_err:
            msg = json.dumps({"id": "", "ok": False, "stdout": "", "stderr": str(parse_err), "result": None})
            real_stdout.write(f"<<<MCP_KERNEL_DONE:{msg}>>>\n")
            real_stdout.flush()
            continue

        req_id = str(req.get("id", ""))
        snippet = str(req.get("code", ""))
        out_buf = io.StringIO()
        err_buf = io.StringIO()
        box = [None]
        ok = True
        prev_hook = sys.displayhook

        def _capture_hook(val):
            if val is not None:
                box[0] = val
                namespace["_"] = val

        try:
            sys.displayhook = _capture_hook
            with contextlib.redirect_stdout(out_buf), contextlib.redirect_stderr(err_buf):
                tree = ast.parse(snippet, "<kernel>", "exec")
                if tree.body and isinstance(tree.body[-1], ast.Expr):
                    if len(tree.body) > 1:
                        prefix = ast.Module(body=tree.body[:-1], type_ignores=[])
                        ast.fix_missing_locations(prefix)
                        runner.runcode(compile(prefix, "<kernel>", "exec"))
                    tail = ast.Interactive(body=[tree.body[-1]])
                    ast.fix_missing_locations(tail)
                    runner.runcode(compile(tail, "<kernel>", "single"))
                elif tree.body:
                    runner.runcode(compile(tree, "<kernel>", "exec"))
                    box[0] = namespace.get("_result_", None)
                err_text = err_buf.getvalue()
                if "Traceback (most recent call last):" in err_text or "Error:" in err_text:
                    ok = False
        except BaseException:
            ok = False
            err_buf.write(traceback.format_exc())
        finally:
            sys.displayhook = prev_hook

        rep = None if box[0] is None else repr(box[0])[:4000]
        reply = json.dumps({
            "id": req_id,
            "ok": ok,
            "stdout": out_buf.getvalue()[-16000:],
            "stderr": err_buf.getvalue()[-8000:],
            "result": rep,
        })
        real_stdout.write(f"<<<MCP_KERNEL_DONE:{reply}>>>\n")
        real_stdout.flush()


if __name__ == "__main__":
    run_kernel_loop()
