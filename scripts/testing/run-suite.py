"""为独立运行的 Swift 和 Python 测试保留退出状态并生成同格式的阶段摘要。"""

import json
import os
from pathlib import Path
import subprocess
import sys
import time


def main(title, command):
    start = time.monotonic()
    code = subprocess.run(command, check=False).returncode
    elapsed = time.monotonic() - start
    status = "failed" if code else "passed"
    row = dict(title=title, status=status, seconds=elapsed)
    folder = Path("output/test-results")
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / "suites.jsonl").open("a", encoding="utf-8") as stream:
        print(json.dumps(row, ensure_ascii=False), file=stream)
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            print(f"- **{status}** {title} · {elapsed:.2f}s", file=summary)
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2:]))
