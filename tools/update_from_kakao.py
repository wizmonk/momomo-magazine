#!/usr/bin/env python3
"""카카오톡 내보내기 txt를 읽어 모모모 매거진 issue.json 요약을 갱신합니다.

기존 ~/workspace/kakao_openchat_summary 의 members/excel 로직이 있으면 재사용하고,
없으면 내장 파서로 회원/일정/구인 건수를 추정합니다.
사용: python3 tools/update_from_kakao.py <카톡.txt> [--issue content/current/issue.json] [--dry-run]
"""
import argparse, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SUMMARY_DIR = Path.home() / "workspace/kakao_openchat_summary"

def count_with_existing(path: Path):
    """기존 members.py/excel_report.py 재사용. 실패하면 None."""
    if not (SUMMARY_DIR / "members.py").exists():
        return None
    sys.path.insert(0, str(SUMMARY_DIR))
    try:
        from collections import Counter
        import members as m  # type: ignore
        import excel_report as x  # type: ignore
        members = m.collect_members(path)
        active = [v for v in members.values() if v.status != "제외(봇/시스템)"]
        counts = Counter(v.number for v in active if v.number)
        dup = sorted(n for n, c in counts.items() if c > 1)
        registry = {}
        reg = SUMMARY_DIR / "members/members_registry.json"
        if reg.exists():
            import json as _j; registry = _j.loads(reg.read_text(encoding="utf-8"))
        msgs = x.parse_messages_with_body(path)
        board = x.extract_board_posts(msgs)
        return {
            "members_total": len(members),  # 기존 집계와 동일 기준(봇 포함 전체)
            "members_without_number": len([v for v in active if not v.number]),
            "duplicate_numbers": sum(counts[d] for d in dup),
            "duplicate_number_list": dup,
            "next_member_number": m.next_available_number(members, registry),
            "schedules": len(x.extract_schedules(msgs, board)),
            "board_posts": len(board),
            "model_recruits": len(x.extract_recruit_posts(msgs)),
        }
    except Exception:
        return None
    finally:
        if str(SUMMARY_DIR) in sys.path:
            sys.path.remove(str(SUMMARY_DIR))

def count_fallback(path: Path):
    text = path.read_text(encoding="utf-8", errors="ignore")
    speakers = set(re.findall(r"^\[([^\]]+)\] \[(?:오전|오후) [^\]]+\]", text, re.M))
    speakers |= set(re.findall(r"^\d{4}년 \d+월 \d+일 (?:오전|오후) [^,]+, ([^:]+):", text, re.M))
    joined = set(re.findall(r"^(.+?)님이 들어왔습니다", text, re.M))
    joined |= set(re.findall(r"^\d{4}년 \d+월 \d+일 (?:오전|오후) [^,]+, (.+?)님이 들어왔습니다", text, re.M))
    names = {n.strip() for n in speakers | joined if "봇" not in n}
    numbered = [n for n in names if re.match(r"^\d{2,3}/", n)]
    nums = [re.match(r"^(\d{2,3})/", n).group(1).zfill(3) for n in numbered]
    dup = [n for n in set(nums) if nums.count(n) > 1]
    return {
        "members_total": len(names),
        "members_without_number": len(names) - len(numbered),
        "duplicate_numbers": sum(nums.count(d) for d in dup),
        "duplicate_number_list": sorted(dup),
        "next_member_number": (max([int(n) for n in nums if int(n) < 100], default=0) + 1),
        "schedules": len(re.findall(r"톡게시판.*일정|친목벙|정기모임|창립총회", text)),
        "board_posts": text.count("톡게시판"),
        "model_recruits": len(re.findall(r"모델 구인|모델·출연 구인|여성 모델 구인", text)),
    }

def main():
    ap = argparse.ArgumentParser(description="카톡 내보내기 txt로 issue.json 요약 갱신")
    ap.add_argument("kakao_txt", help="카카오톡 대화 내보내기 .txt 파일")
    ap.add_argument("--issue", default=str(ROOT / "content/current/issue.json"))
    ap.add_argument("--dry-run", action="store_true", help="파일을 쓰지 않고 결과만 출력")
    args = ap.parse_args()
    src = Path(args.kakao_txt)
    if not src.exists():
        ap.error(f"파일 없음: {src}")
    stats = count_with_existing(src) or count_fallback(src)
    issue_path = Path(args.issue)
    issue = json.loads(issue_path.read_text(encoding="utf-8")) if issue_path.exists() else {}
    issue.setdefault("stats", {}).update(stats)
    issue["updated_from"] = f"카카오톡 대화 ({src.name})"
    print(json.dumps(stats, ensure_ascii=False, indent=2))
    if args.dry_run:
        print("[dry-run] issue.json을 쓰지 않았습니다.")
        return
    issue_path.parent.mkdir(parents=True, exist_ok=True)
    issue_path.write_text(json.dumps(issue, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"갱신 완료: {issue_path}")

if __name__ == "__main__":
    main()
