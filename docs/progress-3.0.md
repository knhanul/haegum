# 3.0 진행표

"자동 시험"은 직접 만든 악보와 실제 프로그램(MuseScore 3.6.2, Audiveris 5.10.2, Chromium)으로 확인한 것입니다. **실제 악보 150곡, 실제 휴대폰과 태블릿, 실제 해금 소리로는 아직 확인하지 않았습니다.** 운영 반영은 [검증 결과](verification.md)에 따로 적습니다.

| 항목 | 상태 | 바꾼 곳 | 통과한 확인 | 남은 확인 |
|---|---|---|---|---|
| P01 기준과 보존 | 구현 | `0004_workshop.sql`, `internal/store/upgrade_test.go` | 2.3 자료를 3.0 으로 올린 뒤 내용이 같음, 되돌린 백업을 다시 올림, 원본 폴더의 내용과 시각이 그대로 | 운영 자료 |
| P02 일괄 등록과 변환 | 구현 | `internal/store/imports.go`, `internal/notation`, `internal/omr/engine.go`, `pages/import.tsx`, `pages/library.tsx`, `lib/ask.ts` | 시험 악보 150개와 오류·중복 묶음, 다시 시작, 다시 등록, NAS 끊김, 변환 중 영상 응답 | 실제 MSCZ |
| P03 운지 사전 | 구현 | `internal/fingering`, `internal/store/symbols.go`, `internal/store/fingering.go`, `pages/dictionary.tsx`, `components/finger-desk.tsx` | 뜻을 정하기 전에는 추천 없음, 추천이 사례로 되돌아가지 않음, 동률, 잠금, 보류, 일괄 취소, 백업 되살리기, 곡을 빼고 맞혀 보기 | 실제 기호로 정확도 |
| P04 편곡과 악기별 판 | 구현 | `music/arrange.ts`, `music/hints.ts`, `music/bars.ts`, `components/arrange-tools.tsx`, `pages/arrange.tsx`, `pages/arrange-home.tsx` | 열한 악기와 직접 더한 악기, 합주, 양손 나누기를 화면에서 저장까지 하고 실제 음과 마디 길이를 원본과 견줌, 모두 MSCZ 로 만든 뒤 다시 열어 비교 | 실제 연주, 운지와 활 후보가 손에 맞는지 |
| P05 기기별 화면 | 구현 | `components/shell.tsx`, `pages/stand.tsx`, `pages/practice.tsx`, `lib/offline.ts`, `public/sw.js` | 1366×768, 1920×1080, 320~430 폭과 가로, 태블릿 두 방향, 17~24마디를 40에서 70까지 일곱 번, 인터넷 없이 열기, 로그아웃 뒤 지움 | 실기기, 펜, 페달 |
| P06 휴대폰 연결 | 구현 | `internal/link`, `lib/link.ts`, `pages/link.tsx` | 두 브라우저, 끊긴 뒤 지금 상태 받기, 쓴 번호와 다른 계정 거절, 중복 명령 버리기 | 실제 휴대폰의 마이크와 카메라 |
| P07 학습과 녹음 | 구현 | `pages/drills.tsx`, `music/drill.ts`, `pages/recording.tsx`, `audio/mix.ts`, `practice/suggest.ts` | 문제와 답, 잡음 줄이기, 자르기, 제안의 까닭 | 실제 해금 녹음 |
| P08 API 와 복구 | 구현 | `internal/api/workshop.go`, [API 명세](api.md) | 다른 계정 차단, 버전 충돌, 백업 | 없음 |
| P09 인수 시험 | 구현 | `e2e/studio.cjs`, `internal/api/workshop_test.go` | 아래 [검증 결과](verification.md) | 실물과 실기기 |

운지, 활, 숨, 줄 자리는 조율과 손 간격, 빠르기로 계산한 후보입니다. 교재나 연주자의 자료에서 가져온 것이 아니므로 고른 것만 악보에 적고, 화면에도 후보라고 적습니다. 해금 운지 사전의 학습 자료로는 쓰지 않습니다.

아직 없는 것: 따로 받은 반주 음원 파일을 악보에 맞춰 트는 기능, 저장한 편곡을 그때의 설정 그대로 편곡 화면에서 다시 여는 기능.

## 메뉴 구성

메뉴는 어느 악기에나 쓰는 것과 악기마다 다른 것으로 나눕니다. 둘 다 `web/src/lib/menu.ts` 의 자료이며, 악기 묶음을 하나 더 적으면 PC 메뉴와 휴대폰 화면에 함께 나타납니다. 예전 주소는 그대로 열립니다.

## 부록 HAEGUM-01~16

2.0 에서 만든 기능을 새 화면으로 옮기고 `e2e/run.cjs` 로 다시 확인했습니다. 항목별 내용은 [2.0 진행표](progress-2.0.md)와 같고, 3.0 에서 달라진 것만 적습니다.

| 항목 | 3.0 에서 달라진 것 | 다시 한 확인 |
|---|---|---|
| 01 곡 중심 구조 | 곡 아래 원본, 편곡, 첼로판이 나란히 보임. 2.0 자료를 옮기지 않고 그대로 씀 | `core`, `practice` |
| 02 개인 악보와 교재 | MSCZ, MSCX 와 폴더째 등록, 휴대폰 촬영 | `scores`, `studio`, `phone` |
| 03 조율과 기준음 | 휴대폰을 음정계로 | `practice` |
| 04 운궁과 박자 | 없음 | `practice` |
| 05 운지, 음계, 청음 | 내 운지 사전, 음자리표·리듬·빈 음·도약 문제 | `practice`, `studio` |
| 06 MusicXML 과 피아노 | 악기 소리 고르기, 숨긴 파트 구별 | `practice` |
| 07 따라 연주 | 목표 속도로 켜면 멈추기 | `practice`, `studio` |
| 08 자동 인식 | 없음 | `scores` (실제 인식) |
| 09 교정과 해금 표시 | 인식한 악보를 고치고, 듣고, 새 판으로 저장하는 흐름을 시험에 더함 | `scores` |
| 10 강의와 악보 왕복 | 교재 쪽까지 함께 이음 | `practice`, `follow` |
| 11 장단 | 없음 | `practice` |
| 12 정간보 | 없음 | `practice`, `scores` |
| 13 루틴과 일지 | 연습 기록으로 오늘 할 것을 제안 | `practice` |
| 14 녹음과 비교 | 자르기, 크기, 울림, 잡음, 반주 섞기. 원본은 남김 | `practice` |
| 15 음정과 박자 | 연결 상태가 나쁘면 박자를 판단하지 않음 | `practice` |
| 16 농현과 강사 비교 | 없음 | `practice` |
