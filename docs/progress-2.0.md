# 2.0 진행표

상태는 "구현과 자동 시험"을 뜻합니다. 실제 교재와 실기기는 [검증 결과](verification.md)에 따로 적습니다.

| 항목 | 상태 | 바꾼 곳 | 통과한 확인 | 남은 확인 |
|---|---|---|---|---|
| HAEGUM-01 곡 중심 구조와 이관 | 완료 | `0003_practice.sql`, `data/pieces.json`, `internal/store/pieces.go`, `pages/library.tsx`, `pages/piece.tsx` | 이관 재실행, 진도·메모·연결 보존, 옛 DB 올리기와 되돌리기 | 없음 |
| HAEGUM-02 개인 악보와 교재 | 완료 | `internal/files`, `pages/upload.tsx`, `components/page-sheet.tsx`, `components/page-adjust.tsx` | PDF·사진·MXL·MIDI 등록, 꼭짓점 맞추기, 휴지통, 용량, 재연결, 사용자 격리 | 없음 |
| HAEGUM-03 조율과 기준음 | 완료 | `pages/basics.tsx`, `pages/settings-practice.tsx` | 마이크 합성 신호, 실제 피아노 음원, 지속음 | 실제 해금 소리 |
| HAEGUM-04 운궁과 박자 | 완료 | `practice/basics.ts`, `practice/transport.ts` | 활 길이와 방향, 연주 중 속도 변경, 무음 구간, 가속 | 없음 |
| HAEGUM-05 운지·음계·청음 | 완료 | `components/fingerboard.tsx`, `music/names.ts` | 음계 진행, 청음 문제와 정답, 추천 운지 | 없음 |
| HAEGUM-06 MusicXML과 피아노 | 완료 | `internal/musicxml`, `web/src/music`, `components/sheet.tsx` | 못갖춘마디, 셋잇단음, 1·2번 끝맺음, 박자·빠르기 변화, 두 파트, 외부 엔티티와 압축 폭탄 차단 | 없음 |
| HAEGUM-07 따라 연주 | 완료 | `practice/phase.ts`, `practice/use-bench.ts`, `pages/practice.tsx` | 6가지 방법, 5회 연습, 응답 중 피아노 무음, 남은 소리 없음, 암보 | 없음 |
| HAEGUM-08 자동 인식 | 완료 | `cmd/omr-worker`, `internal/omr`, `deploy/omr`, `pages/convert.tsx` | 인쇄 PDF 와 비스듬한 사진 23/23, 취소, 강제 종료 뒤 이어받기, 중복 방지 | 설명과 섞인 쪽, 마디줄 없는 산조는 교정 필요 |
| HAEGUM-09 교정과 해금 표시 | 완료 | `music/edit.ts`, `pages/edit.tsx`, `practice/use-marks.ts` | 고치기, 되돌리기, 새 판, 운지·활·시김새·메모 저장 | 없음 |
| HAEGUM-10 강의와 악보 왕복 | 완료 | `pages/learn.tsx`, `/links` | 강의 시각 → 마디 → 같은 시각으로 복귀 | 없음 |
| HAEGUM-11 장단 | 완료 | `music/jangdan.ts`, `pages/basics.tsx` | 11가지 장단, 고쳐 저장, 빈 장단, 잇기, 악보와 함께 | 일부 장단의 빠르기와 구음(화면에 표시) |
| HAEGUM-12 정간보 | 완료 | `music/jeonggan.ts`, `pages/jeonggan-edit.tsx`, `components/jeonggan-source.tsx` | 오선보와 서로 옮기기, 원본 위 칸 표시, 저장 충돌, 연습 | 없음 |
| HAEGUM-13 루틴과 일지 | 완료 | `practice/routine.ts`, `practice/log.ts`, `pages/journal.tsx` | 30·60분 루틴, 실제 소리 낸 시간만 집계, 한국 시각 날짜 경계 | 없음 |
| HAEGUM-14 녹음과 비교 | 완료 | `audio/recorder.ts`, `pages/recording.tsx`, `practice/align.ts` | 서버 거절 때 기기에 남기고 다시 올리기, 배속이 달라도 같은 자리 | 실기기 녹음 형식 |
| HAEGUM-15 음정과 박자 | 완료 | `pitch/`, `components/pitch-meter.tsx` | 20센트 → 21센트, 무음 보류, 지연 재기 | 실제 해금 소리 |
| HAEGUM-16 농현과 강사 비교 | 완료 | `pitch/analyze.ts`, `pages/recording.tsx` | 흔들림 폭과 주기, 영상 구간 번갈아 듣기, 점수 없음 | 실제 해금 소리 |

## 2.1 강의별 악보와 연주 따라 하기

| 항목 | 화면 | 확인 |
|---|---|---|
| 강의별 악보 넣기 | 동영상 관리 › 강의별 악보 넣기 | `lesson_scores_test.go`, `e2e/follow.cjs` |
| 강의에서 바로 보기 | 강의 화면 › 악보 | `e2e/follow.cjs` |
| 연주 구간 정하기 | 동영상 관리 › 연주 구간 | `e2e/follow.cjs` |
| 박자 맞추기와 따라 하기 | 연주 따라 하기 | `follow.test.ts`, `e2e/follow.cjs` |

DB 구조는 바뀌지 않아 2.0 으로 바로 되돌릴 수 있습니다.

## 운영 배포

- 절차: [배포와 운영](operations.md). `deploy.sh <커밋>` 하나로 백업, 앱, 인식 작업기, 개인 파일 대조까지 합니다.
- 2026-12-27 20:53 KST, 커밋 `24bc27c` 를 https://haegum.nuni.co.kr 에 배포했습니다. 과정 4, 강의 77, 교재 연결 62, 진도 3 이 배포 전 백업과 같습니다.
- 배포 직후 인식기가 `/tmp` 실행 금지 때문에 악보를 읽지 못해, 서버에서 `exec` 를 더해 고치고 저장소에도 넣었습니다. 고친 뒤 시험 악보 한 쪽을 약 14초에 읽었습니다.
- 남은 확인: 운영에서 로그인한 뒤의 연습, 녹음, 악보 올리기 화면. [검증 결과](verification.md)의 "운영" 참고.
