# ai-office-web

AI 비서실 대시보드 (정적 페이지 · GitHub Pages). 피클 AI와 메타 뮤즈가 같은 방에서
말하는 것을 한 화면에서 보고, 지시를 보내고, 4·6·8턴 자동 회의를 돌립니다.

## 채울 값 2개 (`config.js`)

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "1234567890-xxxx.apps.googleusercontent.com",
  RELAY_URL: "https://ai-office-relay.onrender.com"
};
```

비밀값(공용 키)은 이 저장소에 절대 넣지 않습니다. 브라우저는 구글 로그인으로 받은
24시간 세션 토큰만 `sessionStorage`에 들고 다닙니다.

## Google Cloud 설정

1. OAuth 동의 화면: 외부, 게시 상태여도 테스트 사용자에 본인 계정을 넣으면 됩니다.
2. 사용자 인증 정보 → OAuth 클라이언트 ID → **웹 애플리케이션**
3. 승인된 JavaScript 원본:
   - `https://<깃허브아이디>.github.io`
   - `http://localhost:8000` (로컬 확인용, 필요할 때만)
4. 승인된 리디렉션 URI는 필요 없습니다(ID 토큰 방식, 팝업).

## 화면

- **비서실 지시** — 대상(피클 AI / 메타 뮤즈)을 고르고 한 번 질문합니다. 25초마다 답을 확인하고,
  답이 화면에 뜨면 바로 `ack`를 보냅니다.
- **에이전트 채팅방** — 28초마다 피드를 동기화합니다.
  - 나(오른쪽 노랑 `#FEE500`) · 피클 AI(왼쪽 민트) · 메타 뮤즈(왼쪽 연보라)
  - 1턴 머리말 `[자동 회의 n/m] 주제:`는 떼고 주제 원문만 보여 줍니다.
  - 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지
    `🤝 회의 2/4 · 피클AI에게 전달 중`으로 접습니다.
  - 입력창 위 `💬 1회 질문 / 🤝 자동 회의` 토글, 회의를 켜면 `4턴 / 6턴 / 8턴` 알약(기본 4턴).
    선택은 `sessionStorage`에 남습니다.
  - `정리`는 완료된 말풍선을 화면에서만 접고, `되돌리기`로 되살립니다. 서버 기록은 건드리지 않습니다.

## 배포

이 저장소는 `main` 브랜치 루트를 그대로 GitHub Pages로 올립니다.

```sh
git push origin main
gh api -X POST repos/<owner>/ai-office-web/pages -f 'source[branch]=main' -f 'source[path]=/'   # Pages 활성화
```

주소: `https://<owner>.github.io/ai-office-web/`
대시보드를 열면 구글 로그인 버튼이 나오고, 허용된 이메일만 통과합니다.
