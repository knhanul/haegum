# 함께 쓰는 자료와 라이선스

앱 코드 밖에서 가져온 것만 적습니다. 소리와 글꼴은 모두 앱 안에서 직접 내려주며 외부 주소로 요청하지 않습니다.

| 이름 | 쓰는 곳 | 라이선스와 출처 |
|---|---|---|
| Salamander Grand Piano | 피아노 소리(`@audio-samples/piano-mp3-velocity8`) | CC BY 3.0, Alexander Holm. 크기를 줄인 MP3 를 그대로 쓰고 재생할 때 음높이와 길이만 맞춥니다 |
| Verovio 6.5 | 오선보 그리기(브라우저, WebAssembly) | LGPL-3.0, [RISM Digital Center](https://github.com/rism-digital/verovio). 고치지 않은 npm 배포본 |
| Leipzig | 오선보 음악 글꼴, 메뉴 그림과 앱 아이콘의 음악 기호 | SIL Open Font License 1.1, Verovio 에 들어 있는 글꼴 |
| PDF.js 6.5 | PDF 보기 | Apache-2.0, Mozilla |
| Audiveris 5.10.2 | 자동 악보 인식(서버의 별도 컨테이너) | AGPL-3.0, [소스](https://github.com/Audiveris/audiveris/tree/5.10.2). 고치지 않은 공식 배포본을 별도 프로그램으로 실행합니다. 앱에 묶거나 링크하지 않습니다 |
| hls.js 1.7 | 스마트폰용 영상 재생 | Apache-2.0, [video-dev](https://github.com/video-dev/hls.js) |
| FFmpeg | 스마트폰용 영상 변환(서버의 별도 컨테이너) | GPL-2.0 이상, Alpine 배포본을 별도 프로그램으로 실행합니다 |
| MuseScore 3.6.2 | MSCZ 를 읽고 쓰기, PDF·MIDI·MP3 만들기(서버의 별도 컨테이너) | GPL-2.0, [소스](https://github.com/musescore/MuseScore/tree/v3.6.2). 고치지 않은 공식 배포본을 별도 프로그램으로 실행합니다. 앱에 묶거나 링크하지 않습니다 |
| Pretendard | 화면 글꼴 | SIL Open Font License 1.1, [길형진](https://github.com/orioncactus/pretendard) |
| 고운바탕 | 곡 제목 글꼴(`@fontsource/gowun-batang`) | SIL Open Font License 1.1 |
| 나눔고딕 | 변환한 PDF 의 한글(작업기 컨테이너) | SIL Open Font License 1.1, 네이버 |
| qrcode-generator | 휴대폰 연결 QR | MIT |
| React, React Router, Tailwind CSS, Vite | 화면 | MIT |
| modernc.org/sqlite | 서버 DB | BSD-3-Clause |

장구, 메트로놈, 지속음은 브라우저에서 합성한 소리입니다. 시험용 악보(`e2e/fixtures`, 연습용 "아침 활 연습")는 이 저장소에서 새로 만들었습니다.

## 장단 자료의 출처

화면의 장단마다 출처 링크가 있습니다. 구음과 박의 자리는 국립국악원 [국악사전](https://www.gugak.go.kr/ency)의 자진모리·중모리·중중모리·굿거리·휘모리 항목과 [한국민족문화대백과](https://encykorea.aks.ac.kr)의 장단·진양·엇모리·타령 항목, 위키백과 장단 항목을 서로 견주었습니다. 출처에서 빠르기나 전체 구음을 확인하지 못한 장단(세마치, 휘모리, 진양조, 엇모리, 타령, 잦은타령)은 화면에 그렇게 적었습니다. 유파와 선생님마다 다르므로 "고쳐서 내 장단으로"로 바꿔 쓸 수 있습니다.
