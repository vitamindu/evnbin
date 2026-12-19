# 22 파이터 숙련도·다른 사람 프로필

코드: `src/data/mastery.ts`(공용), `src/ui/masteryBadge.ts`, 서버 `server/accounts.ts`(`applyMatchResults`·`publicProfile`), `GET /api/user?nickname=`.

- 경험치는 계정 파이터 기록(`fighters[id].mastery`)에 누적. 게스트·오프라인에는 없다.
- 얻는 양: `30 + 승리 20 / 무승부 10 + 킬×8 + floor(피해량/500)` (피해량은 실제 입힌 피해).
- 레벨 L→L+1 비용 `100 + 50L + 5L²`. 레벨 상한 없음.
- 문양 등급(레벨 시작): 0 입문 / 1 견습 3 / 2 숙련 8 / 3 15 / 4 25 / 5 40 / 6 60 / 7 85 / 8 프리즘 120. 등급 정의·색은 `MASTERY_TIERS`.
- 표시: 파이터 카드(배지 + 등급 테두리), 파이터 상세(진행 막대), 프로필의 대표 파이터.
- 다른 사람 프로필: 랭킹·친구 줄 클릭 → `openUserProfile`. 내 프로필 화면과 같고 사진 변경·전적 버튼은 숨김(읽기 전용). 로그인(토큰) 필요.
