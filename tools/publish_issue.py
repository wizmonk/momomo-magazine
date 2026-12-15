#!/usr/bin/env python3
"""현재 호를 고정 스냅샷으로 보관하고 다음 호 골격을 만듭니다.

사용: python3 tools/publish_issue.py [--theme "새 테마"] [--dry-run]
- content/current/issue.json -> content/issues/<호수:02d>/issue.json (status=fixed, 수정 불가 표기)
- content/issues/index.json 아카이브 목록 갱신
- 다음 호 골격: 호수+1, 테마/배경 교체 필요 표시, 카드는 비움(예시 콘텐츠 교체)
"""
import argparse, copy, json
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KST = timezone(timedelta(hours=9))

def main():
    ap = argparse.ArgumentParser(description="현재 호 고정 보관 + 다음 호 골격 생성")
    ap.add_argument("--theme", default="", help="다음 호 테마 (비우면 교체 필요로 표시)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    cur_path = ROOT / "content/current/issue.json"
    cur = json.loads(cur_path.read_text(encoding="utf-8"))
    n = int(cur.get("issue", 1))
    dest = ROOT / f"content/issues/{n:02d}/issue.json"
    if dest.exists():
        raise SystemExit(f"이미 고정된 호입니다: {dest} (고정판은 덮어쓰지 않습니다)")
    fixed = copy.deepcopy(cur)
    fixed["status"] = "fixed"
    fixed["fixed_at"] = datetime.now(KST).isoformat(timespec="seconds")
    fixed["note"] = "수정 불가 스냅샷. 정정은 표기로 남깁니다."
    nxt = copy.deepcopy(cur)
    nxt.update({"issue": n + 1, "issue_label": f"ISSUE {n+1:02d}", "status": "draft",
                "theme": args.theme or "교체 필요", "temporary_content": True,
                "cards": [], "updated_from": "다음 호 골격 — 카톡 대화 입력 대기"})
    if isinstance(nxt.get("background"), dict):
        nxt["background"] = {"type": "gradient", "css": "", "photo_slot": "cover", "note": "호별 배경 교체 필요"}
    index_path = ROOT / "content/issues/index.json"
    index = json.loads(index_path.read_text(encoding="utf-8")) if index_path.exists() else {"issues": []}
    entry = {"issue": n, "issue_label": cur.get("issue_label", f"ISSUE {n:02d}"),
             "title": cur.get("theme", ""), "theme": cur.get("theme", ""),
             "path": f"content/issues/{n:02d}/issue.json", "fixed": True}
    index["issues"] = [e for e in index.get("issues", []) if e.get("issue") != n] + [entry]
    index["issues"].sort(key=lambda e: e["issue"])
    nxt["archive"] = index["issues"]
    print(f"고정: ISSUE {n:02d} -> {dest.relative_to(ROOT)}")
    print(f"다음 호 골격: ISSUE {n+1:02d} 테마={nxt['theme']}")
    if args.dry_run:
        print("[dry-run] 파일을 쓰지 않았습니다.")
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(fixed, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    index_path.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    cur_path.write_text(json.dumps(nxt, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("완료. 다음 호 배경·예시 콘텐츠를 교체한 뒤 월요일 오전 10시에 발행하세요.")

if __name__ == "__main__":
    main()
