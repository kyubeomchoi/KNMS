# IN-NetDeck

IN-NetDeck은 시험함의 설비·네트워크를 관제하고, 서버 연결 진단과 시험 개통 업무를 수행하는 개발판입니다. 저장소 이름은 **KNMS**입니다. 시험 인벤토리 339대 중 물리서버 5대를 42U 랙 2개에 3대와 2대로 배치했습니다. 관제·관리 12개, 개통 4개, 운용 점검·가상화 각 1개 화면을 제공합니다.

**배포 기본값은 SIMUL입니다.** 시험 관제·개통을 유지하면서 상단의 REAL에서 승인된 Proxmox와 Linux Host Agent 계측값을 분리 조회할 수 있습니다. 실연동 파일은 기본 배포에 포함되지 않으며, 공급사 연동과 현장 인수는 별도 증빙이 필요합니다.

- [개발 진척표와 검증](docs/PROGRESS.md)에서 마스터 G0–G5, M01–M44, S2 P01–P15의 구현·시험·현장 의존성을 확인합니다.
- [사용자 매뉴얼 PDF](docs/manuals/IN-NetDeck-User-Guide.pdf) · [편집용 DOCX](docs/manuals/IN-NetDeck-User-Guide.docx)
- [운영자 매뉴얼 PDF](docs/manuals/IN-NetDeck-Operator-Guide.pdf) · [편집용 DOCX](docs/manuals/IN-NetDeck-Operator-Guide.docx) · [매뉴얼 전체 ZIP](docs/manuals/IN-NetDeck-Manuals.zip)
- [LAB 운영서](docs/LAB-OPERATIONS.md)에서 일일 상태 점검, 작업 대조와 재기동, 증상별 조치·예방정비를 확인합니다.
- [화면과 사용법](#화면)에서 18개 메뉴를 확인합니다. 매뉴얼과 [기존 화면 갤러리](docs/SCREENSHOTS.md)는 SIMUL 기준입니다.

## SIMUL과 REAL

상단 **SIMUL** 또는 **REAL**을 선택합니다. 현재 모드는 화면 상단에 표시되며 **SIMUL**로 돌아오면 이전 시험 화면과 작업 이력을 이어서 조회합니다. 브라우저 링크에 모드를 포함하려면 `/?mode=REAL#virtualization` 또는 `/?mode=SIMUL#alarms`를 사용합니다.

| 모드 | 데이터와 작업 범위 |
| --- | --- |
| SIMUL · 기본 | 합성 장비·장애·가입자·KPI를 표시합니다. 프로필 9종은 각각 지정된 루프백 시험 서비스와 통신합니다. 계정 권한이 허용할 때 시험 프로필 변경, 장애 인지, 시험 개통을 진행할 수 있습니다. |
| REAL · 읽기 전용 | **Proxmox 가상화**는 승인 클러스터를 조회합니다. **통합현황**, **자산 인벤토리**, **서버 자원**, **운용 점검**은 등록된 Linux Agent 계측값을 조회합니다. 원천이 미설정 또는 미수집이면 그 상태를 표시합니다. 시험 개통·설정 변경은 SIMUL에서 이용합니다. |

전환은 조회 모드를 바꿉니다. 현장 원천 등록은 배포 담당자가 [Proxmox 설정](#proxmox-5개-물리-노드와-게스트-조회)과 [Linux Agent 설정](#linux-host-agent-실측-연동)을 검토해 별도로 적용합니다. 외부에 공개되지 않는 관리 경로, 승인된 대상·포트와 인증서, 계정·비밀 정책은 현장에서 확정합니다. 선택형 LAB 로그인과 조회·변경 역할 구분은 [선택형 LAB 로그인](#선택형-lab-로그인)에 있습니다.

## 현재 개발 진척

2026-12-08 기준입니다. 각 항목의 **진척률은 확인한 조건 수 ÷ 표시한 전체 조건 수**로 계산합니다. 조건별 가중치는 1이며, 브라우저·자동시험·실행 결과로 확인한 조건에만 ✓를 표시합니다. ○는 미구현 또는 미검증입니다. 시험 데이터와 현장 실측을 구분하며, 현장 증빙을 요구하는 조건에는 LAB 확인을 대신 반영하지 않습니다. 표 사이의 조건은 중복될 수 있어 표 전체를 합산해 제품 완성률로 쓰지 않습니다. 일반 표시값은 정수 백분율로 반올림했습니다.

| 항목 | 진척률 | 확인한 조건 | 남은 조건 |
| --- | ---: | --- | --- |
| 관제 웹 화면 | `3/4` · **75%** | ✓ LAB 18개 메뉴 표시<br>✓ 2랙·토폴로지·장애·자산 화면 확인<br>✓ 캡처 모드 및 PNG 30장 확인 | ○ 현장 배치·실측값 화면 인수 |
| 서버 수집·연결 설정 | `6/7` · **86%** | ✓ 9개 옵션과 프로필 저장/JSON<br>✓ HTTP<br>✓ Redfish<br>✓ SNMPv3<br>✓ Host Agent<br>✓ REST·가상화 API·HTTPS Probe·Syslog/TLS·SFTP SIMUL 통신 | ○ 승인 실장비 연동 |
| Proxmox 조회 | `4/5` · **80%** | ✓ HTTPS 조회 전용 API<br>✓ 노드 5대·게스트 20개<br>✓ 필터·모바일<br>✓ 실패 시 이전 표본 상태 | ○ 운영 클러스터 토큰·전체 ACL 검증 |
| 운용 점검·SQLite | `3/5` · **60%** | ✓ SQLite·수집·개통 상태<br>✓ 백업/복원과 덮어쓰기 거부<br>✓ 수집 오류와 마지막 성공·우선 조치·민감정보를 제외한 JSON | ○ 담당자 알림·운영 보존 정책<br>○ 정기 복구 훈련·증빙 |
| 자동시험 | `33/33` · **100%** | ✓ 관제·개통·접근 통제, SIMUL/REAL 원천 격리, 실측 Agent, Probe 이력·보존에 대한 Node 테스트 | ○ 현장 장비·부하·인수 시험은 별도 집계 |
| 호스트 Agent·품질 측정 | `2/4` · **50%** | ✓ 합성 Host Agent 및 Linux HTTPS 송신·수신<br>✓ Rocky Linux 9.9 컨테이너에서 OS 지표 수집과 TLS 전송 검증 | ○ 현장 품질 Probe와 거점 승인<br>○ Rocky 운영 설치·철회 및 현장 단절 재전송 검증 |
| 운영 인증·감사 | `2/4` · **50%** | ✓ 관리 요청 출처·형식 검증<br>✓ 선택형 LAB 로그인과 서버 역할 통제 | ○ 계정 조직/거점 정책·MFA·감사<br>○ K-RMF 검증·운영 승인 |
| 현장 인수·이중화 | `1/4` · **25%** | ✓ 단기 LAB 조회 시험 | ○ 실장비 인수 시험<br>○ 실제 부하 24시간 운전<br>○ 이중화 장애영역 전환·복원 |
| 관제 요구 M01–M44 | `47/176` · **27%** | 아래 44개 요구의 확인 조건 합계. M06 인지·조치 기록, M25 상세·메모·내보내기, M41 HTTPS Probe 이력·내보내기 추가 | 실제 권한·실장비·규칙·운영 검증 |
| 개통 요구 P01–P15 | `30/60` · **50%** | 아래 개통 요구 15개 항목의 확인 조건 합계 | 실제 Core·제조사 규격·운영 권한 |
| 마스터 단계 G0–G5 | `13/24` · **54%** | 아래 6단계의 확인 조건 합계 | 완전 통과 **0/6** |
| 운영 반입 조건 | `9/32` · **28%** | 아래 8개 항목의 준비 조건 합계 | 운영 반입 승인·조건 전부 충족 **0/8** |

이번 변경에서 서버 수집·연결 설정은 **5/7 → 6/7**, 호스트 Agent·품질 측정은 **1/4 → 2/4**, 관제 요구는 **43/176 → 47/176**입니다. 현장 반입과 개통의 확인 조건은 [개발 진척표](docs/PROGRESS.md#이번-구현의-기능-증빙)에 따로 기록했습니다.

관제·개통의 각 기능에는 원문 요구를 바탕으로 확인 조건 4개를 지정했습니다. M 항목의 쪽수는 마스터 문서 부록 A의 S1 참조이며, P 항목은 첨부 S2 개통 운용자지침서의 PDF 실제 쪽수입니다. [개발 진척표와 시험 근거](docs/PROGRESS.md)

### 요구사항별 진척

<details>
<summary>관제 M01–M44 · 항목별 진척률과 4개 조건</summary>

| 항목 | 진척률 | 확인 조건 | 원문 쪽 |
| --- | ---: | --- | --- |
| M01 로그인·계정 | `2/4` · **50%** | ✓ 선택형 LAB 로그인과 로그아웃 · ✓ 세션 만료·비인가 API 거부 · ○ 계정 신청·찾기·복구 · ○ 승인 계정 체계 연계 | 9–13 |
| M02 조직·거점 권한 | `1/4` · **25%** | ✓ 읽기·변경 역할 분리 · ○ 조직·거점별 URL/API 권한 · ○ 권한 편집·변경 감사 · ○ 운영 권한 인수 | 9, 19, 24, 49, 104 |
| M03 통합현황 대시보드 | `2/4` · **50%** | ✓ 자산·등급별 장애 요약 · ✓ 24시간 트래픽과 주간 현황 연결 · ○ SIM·DU/RU·지도 통합 · ○ 실제 통합지표 인수 | 14–18 |
| M04 전체 통합 모니터링 | `2/4` · **50%** | ✓ 시험 토폴로지·백본 상태 · ✓ 화면에서 수집 상태 갱신 · ○ 다거점 부대·개통 카드와 권한 · ○ 실제 거점 관제 인수 | 19–23 |
| M05 거점 상세 모니터링 | `1/4` · **25%** | ✓ 시험함 설비·장애·배치 조회 · ○ 복수 거점과 주간 트래픽 · ○ URL 거점 권한·미연동 안내 · ○ 실제 거점별 인수 | 24–26 |
| M06 장애 드릴다운 | `2/4` · **50%** | ✓ 장비·등급·발생과 해제 시각 · ○ 공급사 코드·원문 상세 · ✓ 인지와 조치 메모 기록 · ○ 실장비 이벤트 검증 | 21, 25, 29 |
| M07 랙 실장도 | `2/4` · **50%** | ✓ 42U 두 랙과 3/2대 실장 · ✓ 전면·입체·장비 상태 선택 · ○ 장비별 당일 부하 추이와 편집 · ○ 실제 실장·전원·망 확인 | 27–30 |
| M08 트래픽 발생 | `2/4` · **50%** | ✓ 시험 서비스·PDCP·AIR 추이 · ✓ 주간 전송량과 표시 기간 전환 · ○ 성공률 동시 집계·확대 팝업 · ○ EMS 원천·단위 검증 | 30–34 |
| M09 설비 현황 집계 | `2/4` · **50%** | ✓ 시험 유형별 수량 집계 · ✓ 상태별 수량 조회 · ○ CP/UP·기지국·보안 분류 매핑 · ○ 실제 인벤토리 검증 | 34–35 |
| M10 장애 일계 | `1/4` · **25%** | ✓ 현재 설비 유형·등급별 집계 · ○ 거점별 전일 장애 집계 · ○ 다섯 원인 유형 집계 · ○ 실이력 대조 | 35–37 |
| M11 월간 가용성 | `2/4` · **50%** | ✓ 30일 시험 가용·관측률 · ✓ MTBF·MTTR과 정비·미수집 구분 · ○ MTTF·실정비 시간 산정 기준 · ○ 운영 SLA 검증 | 38–41 |
| M12 서버 Worst 5 | `2/4` · **50%** | ✓ CPU·메모리·디스크·I/O 순위 · ✓ 80% 이상 강조·결측 제외 · ○ 실 OS·NIC 수집과 이력 · ○ 현장 표본 검증 | 42 |
| M13 RAN·세션 품질 | `2/4` · **50%** | ✓ 시험 RRC·DRB·PDU 시도·성공률 · ✓ 범위 전환과 지표 근거 표시 · ○ QoS Flow 동등 차트·15분 실집계 · ○ EMS 기준값 대조 | 43–45 |
| M14 Core·트래픽 품질 | `2/4` · **50%** | ✓ 시험 GTP·PDCP·Ethernet·등록/인증 · ✓ 기간 전환과 지표 미확정 표시 · ○ DNN·AIR MAC·모든 실성공률 집계 · ○ 현장 Core/EMS 대조 | 46–48 |
| M15 국사 관리 | `0/4` · **0%** | ○ 국사 등록/검색과 불변 ID · ○ 주소·설치·GPS 수정 · ○ 일괄 삭제·엑셀·권한 · ○ 설치 원장 인수 | 49–51 |
| M16 시설 분류 | `1/4` · **25%** | ✓ 시험 장비 분류·조회 · ○ 요구 여섯 분류의 코드와 등록 규칙 · ○ DU/RU/ICS 세부 관계 검증 · ○ 실제 분류 사전 승인 | 52 |
| M17 주제어 설비 관리 | `0/4` · **0%** | ○ 제어 설비 등록·검색 · ○ 국사·EMS·담당자·모델 연결 · ○ 변경·일괄 삭제·엑셀 · ○ 현장 제어설비 대조 | 53–58 |
| M18 기지국 설비 관리 | `0/4` · **0%** | ○ DU/RU 인벤토리 등록·검색 · ○ DU/RU·국사·EMS·담당자 연결 · ○ 변경·삭제·엑셀 · ○ 실제 기지국 대조 | 59–62 |
| M19 운영 설비 관리 | `0/4` · **0%** | ○ 운영 설비 CRUD · ○ EMS·납품사·담당자 연결 · ○ 조건 검색·엑셀 · ○ 승인 인벤토리 인수 | 63–65 |
| M20 응용 설비 관리 | `1/4` · **25%** | ✓ 응용서버 조회와 수집 프로필 · ○ 모델·국사·담당자 연계 관리 · ○ 시설 CRUD·일괄 엑셀 · ○ 실제 응용 서버 검증 | 66–68 |
| M21 네트워크 설비 관리 | `1/4` · **25%** | ✓ 시험 L3·CPE 자산 조회 · ○ 모델·국사·담당자·EMS 연결 · ○ 시설 수정·삭제·엑셀 · ○ 실 네트워크 장비 검증 | 69–71 |
| M22 공통 설비 관리 | `1/4` · **25%** | ✓ 시험 UPS 등 공통 자산 조회 · ○ 모델·국사·담당자 연계 · ○ 시설 수정·삭제·엑셀 · ○ 실제 공통 설비 검증 | 72–74 |
| M23 실시간 장애 | `2/4` · **50%** | ✓ 활성 장애와 등급별 건수 · ✓ 재수집 중복 억제·정상 후 해제 · ○ 인지·내보내기 확인, 수동 종료·음원 미충족 · ○ 운영 장애 관리 검증 | 75–79 |
| M24 장애 상세·메모 | `1/4` · **25%** | ✓ 조회 결과에 상태·시각·장치 · ○ 장애 원문·원인·조치 가이드 · ○ 메모 등록·변경 감사 · ○ 실제 장애 처리 이력 검증 | 78–81 |
| M25 장애 이력 | `2/4` · **50%** | ✓ 발생·해제 시각과 최근 이력 · ○ 등급·관측·인지 필터 확인, 기간·코드 검색 미충족 · ✓ 상세·인지 메모·조회 결과 CSV · ○ 운영 이력 보존 검증 | 80–81 |
| M26 토폴로지 감시 | `2/4` · **50%** | ✓ 시험 연결·상태·그룹 선별 · ✓ 확대/축소와 평면·입체 보기 · ○ 도메인·라벨·실시간 상세 설정 · ○ 현장 망 연결도 대조 | 82 |
| M27 성능 감시 | `1/4` · **25%** | ✓ 시험 성능 그래프와 기간 조회 · ○ 장치·지표 조합 및 그리드 · ○ 5분 집계·사용자별 실이력 · ○ 수집·성능 기준 검증 | 82–84 |
| M28 성능 임계치 | `0/4` · **0%** | ○ 장치/지표별 규칙 CRUD · ○ 등급·상하한·히스테리시스 · ○ 알람 문구·엑셀·검증 · ○ 현장 임계치 인수 | 85–87 |
| M29 성능 화면 설정 | `0/4` · **0%** | ○ 이름·메모와 사용자 뷰 저장 · ○ 분할·장비·지표 선택 · ○ 미리보기·편집·재접속 유지 · ○ 운용 성능 검증 | 87–91 |
| M30 성능 뷰 | `0/4` · **0%** | ○ 개인 저장 뷰 조회 · ○ 팝업 제한·중복 방지 · ○ 다중 차트 자동 갱신 검증 · ○ 현장 화면 인수 | 91–92 |
| M31 서버 목록 | `2/4` · **50%** | ✓ 시험 서버 ID·상태·자원 조회 · ✓ 랙 배치와 서버별 프로필 확인 · ○ 운영 그룹·OS 버전·IP·통신 이력 · ○ 실제 서버 매핑 확인 | 93 |
| M32 서버 상세 | `2/4` · **50%** | ✓ 랙 상세와 수집 출처·CPU · ✓ Redfish 물리 CPU·메모리 대조 · ○ 게스트 프로세스·mount·NIC 시계열 · ○ 실 OS/Agent 검증 | 94–96 |
| M33 프로세스 관제 | `0/4` · **0%** | ○ 이름·포트·명령행 수집 · ○ 감시 규칙·자동복구 정책 · ○ 허용 스크립트·재시도·감사 · ○ 실제 OS 승인 및 훈련 | 97–99 |
| M34 프로세스 복구 이력 | `0/4` · **0%** | ○ 복구 실행·결과 저장 · ○ 서버·프로세스·시도수 조회 · ○ 조건 검색·감사 내보내기 · ○ 실제 복구 시험 | 98 |
| M35 프로세스 상세 | `0/4` · **0%** | ○ PID·상태·CPU·메모리 수집 · ○ RSS·스레드·실행 인수·검색 · ○ 기간별 이력과 보존 검증 · ○ 실제 Agent·권한 검증 | 100–101 |
| M36 감시 도메인 | `0/4` · **0%** | ○ 트리 등록·편집·삭제 · ○ 장치·하위 도메인 연결 · ○ ROOT·순환·중복 검증 · ○ 운영 권한과 트리 인수 | 101–104 |
| M37 알람 사전 | `0/4` · **0%** | ○ 코드·모델 기준정보 관리 · ○ 임계치·원인·조치와 모델 매핑 · ○ 변경 감사·정합성 검증 · ○ 공급사 코드 사전 승인 | 105–107 |
| M38 토폴로지 편집 | `0/4` · **0%** | ○ 노드 드래그·그룹화 · ○ 링크·텍스트·속성 편집 · ○ 편집 버전 저장과 감사 · ○ 현장 배선 확인 | 108 |
| M39 가청 설정 | `0/4` · **0%** | ○ 장비·등급별 음원 지정 · ○ 기본 음원·파일 등록/삭제 · ○ 설정 저장·권한 검증 · ○ 운용 음원 정책 승인 | 109–110 |
| M40 시스템통계·보고서 | `1/4` · **25%** | ✓ 시험 KPI 집계와 월간 사례 · ○ 장비·지표·기간 보고서 선택 · ○ 시간/일/월 내보내기 · ○ 운영 보고서 재현 검증 | 111 |
| M41 품질 측정 이력 | `2/4` · **50%** | ✓ SIMUL HTTPS Probe 측정 기록 저장 · ○ 기간·서버 ID 필터 확인, 위치 검색 미충족 · ✓ 건수·상세·필터 결과 내보내기 · ○ 승인된 현장 측정 | 112–113 |
| M42 품질 측정 통계 | `0/4` · **0%** | ○ 실측 TCP/RTT/RSRP 집계 · ○ 기간·시간·거점 필터 · ○ 기준 등급 분포·오류 검증 · ○ 현장 지표 대조 | 114 |
| M43 품질 측정 지도 | `0/4` · **0%** | ○ 측정 점·히트맵 · ○ 배경 지도·품질 범례 · ○ 상세·위치정보 권한 · ○ 승인 지도 및 현장 실측 | 115–116 |
| M44 운용·예방정비 | `3/4` · **75%** | ✓ 수집·SQLite·개통 점검 표시 · ✓ LAB 백업과 복원·운영서 · ✓ 최근 성공·우선 조치·민감정보를 제외한 진단 JSON · ○ 운영 재기동·보존 자동화 및 현장 훈련 | 117–122 |

</details>

<details>
<summary>개통 P01–P15 · 항목별 진척률과 4개 조건</summary>

| 항목 | 진척률 | 확인 조건 | 원문 쪽 |
| --- | ---: | --- | --- |
| P01 개통 대시보드 | `2/4` · **50%** | ✓ 시험 자원과 처리 상태 · ✓ 월별 추이·제조사 집계 · ○ 조직·유형 권한 필터 · ○ 실개통 집계 대조 | 8, 23 |
| P02 번호 자원 | `2/4` · **50%** | ✓ 번호 풀·할당률·잔여량 · ✓ 점유 지도와 동시 예약 검증 · ○ 조직 필터·현장 번호 규약 · ○ 승인 대역 검증 | 9–10 |
| P03 단말 모델 | `2/4` · **50%** | ✓ 시험 모델 등록·변경·비활성화 · ✓ 목록·검색·시험 CSV · ○ 운영 XLSX와 권한·감사 · ○ 실제 모델코드 인수 | 11–12 |
| P04 단말 조회 | `2/4` · **50%** | ✓ 시험 식별자·시리얼·상태 조회 · ✓ 시험 검색 및 CSV · ○ 운영 IMEI·기관·개통일 권한 검색 · ○ 실제 자료 대조 | 12 |
| P05 단말 등록 승인 | `2/4` · **50%** | ✓ 시험 CSV 양식·검증·중복 차단 · ✓ 등록 대기와 승인/반려 · ○ 실제 XLSX·역할 분리 · ○ 운영 승인·감사 인수 | 13 |
| P06 SIM 모델 | `2/4` · **50%** | ✓ 시험 모델 등록·변경·비활성화 · ✓ 제조사·유형 조회·시험 CSV · ○ 실제 모델 규격·엑셀 권한 · ○ 제조사 계약 검증 | 14–15 |
| P07 SIM 제작 | `2/4` · **50%** | ✓ 제작 요청·확정·완료/취소 · ✓ 비밀값 없는 시험 Input과 이력 · ○ 제조사 계약·납품·키관리 · ○ 운영 승인 시험 | 16–17 |
| P08 SIM 조회 | `2/4` · **50%** | ✓ 합성 SIM 식별자·상태 검색 · ✓ 시험 CSV 내보내기 · ○ 기관·망 필터와 권한 마스킹 · ○ 실가입자 범위 인수 | 17 |
| P09 SIM 등록 승인 | `2/4` · **50%** | ✓ 시험 CSV 검증·대기 · ✓ 검토·승인/반려·중복 차단 · ○ 제조사 Output 및 OPc 보안 참조 · ○ 실제 SIM 승인 연동 | 7, 18 |
| P10 IP 자원 | `2/4` · **50%** | ✓ 시험 IPv4 풀·범위와 중첩 검사 · ✓ 예약·할당 조회 · ○ 운영 DNN·망/사이트 정책 예외 · ○ 실제 IP 계획 승인 | 19 |
| P11 개통 | `2/4` · **50%** | ✓ 자원 매핑·번호 자동/수동 예약 · ✓ 승인·시험 Core 실행과 응답유실 대조 · ○ 운영 권한·예약 정책·상호운용 · ○ 승인된 실 Core 인수 | 20–21 |
| P12 변경 | `2/4` · **50%** | ✓ 시험 가입 변경과 전후 기록 · ✓ 실패 전 할당 보존·대조 · ○ 실제 서비스 규칙·부분 실패 보상 · ○ 실 Core 변경 및 롤백 인수 | 21–22 |
| P13 해지 | `2/4` · **50%** | ✓ 시험 해지 요청·승인·실행 · ✓ 미확정 예약 유지·성공 후 회수 · ○ 실제 해지 권한과 예외 정책 · ○ 실 Core 해지 확인 | 22 |
| P14 현황 | `2/4` · **50%** | ✓ 시험 가입·작업·상태 통계 · ✓ 상태 검색·시험 CSV · ○ 실제 USIM 필드 마스킹과 장기 집계 · ○ 운영 내보내기 승인 | 23–25 |
| P15 운영절차 | `2/4` · **50%** | ✓ 공용 DB/수집/작업 점검과 운영서 · ✓ 전송 중 재기동 대조·백업 복원 · ○ 플랫폼 역할·경보·자동 점검 기록 · ○ 운영 장애 훈련 | 26–31 |

</details>

### 조건별 확인 방법

- 관제·구성·성능 조건은 LAB 메뉴를 열어 화면과 자산/KPI 표시를 비교합니다. 원천이 없는 지표는 미수집으로 표시되며, 장비 선택·검색·표본 변경 재현과 30개 PNG는 [화면 갤러리](docs/SCREENSHOTS.md)에서 확인합니다.
- 프로필 저장·수집·장애 상태 확인은 [관제 통합 시험](tests/admin-integration.test.mjs)과 [프로토콜 시험](tests/protocols.test.mjs)으로 재현합니다.
- 개통 CSV·pool·SIM 제작은 [개통 자원 시험](tests/provisioning-resources.test.mjs), 승인·중복 예약·Core 결과 대조·재시작은 [개통 작업 시험](tests/provisioning-jobs.test.mjs)으로 재현합니다.
- 로그인·세션 만료·역할 차단은 [접근 통제 시험](tests/access-control.test.mjs), 진단 우선순위·민감정보를 제외한 JSON은 [운용 진단 시험](tests/operations-diagnostics.test.mjs)으로 재현합니다.
- 가상화의 시험 노드/게스트 조회·오류는 [Proxmox 시험](tests/proxmox.test.mjs), SQLite 보존·복원은 [백업 시험](tests/lab-backup.test.mjs)으로 재현합니다.

### 개발 단계 G0–G5

단계의 네 조건을 모두 확인했을 때 통과로 집계합니다. 현재 **0/6단계 완전 통과**입니다.

| 항목 | 진척률 | 확인 조건 |
| --- | ---: | --- |
| G0 개발 골격 | `3/4` · **75%** | ✓ 로컬 실행·버전 잠금 · ✓ 요구사항·출처 매핑 · ✓ 저장 구조·LAB 복원 확인 · ○ 승인 운영 패키지·이관 |
| G1 인증·첫 수집 경로 | `2/4` · **50%** | ✓ 실제 시험 소켓→Collector→DB · ✓ 상태·알람·화면과 LAB 권한 검증 · ○ 제품 객체 권한·감사 · ○ 실장비/운영 접속 검증 |
| G2 관제 업무 | `2/4` · **50%** | ✓ 2랙·토폴로지·자산 조회 · ✓ 장애/성능/통계 LAB 표시 · ○ 장애 인지 확인, 임계치·관리 CRUD 미충족 · ○ M01–M44 전체 인수 |
| G3 Agent·Probe | `2/4` · **50%** | ✓ 회귀 가능한 합성 Host Agent HTTPS · ✓ 표본 무결성·결측 시험 · ○ Rocky 컨테이너 실측과 시험 Probe 확인, 현장 Probe 미확인 · ○ 내구 큐·철회·재전송 현장 검증 |
| G4 개통 | `2/4` · **50%** | ✓ 시험 자원·승인·작업 경로 · ✓ Core 재조회·중복·복원 검사 · ○ 제조사 파일·예약 정책·부분 실패 · ○ P01–P15와 실제 권한 인수 |
| G5 운영 검증 | `2/4` · **50%** | ✓ LAB 자동시험과 캡처 · ✓ 백업 복원과 상태·진단 점검 · ○ 운영 보안·패키지·시험 완료 · ○ 24시간·장애영역·현장 인수 |


## 화면

| 메뉴 | URL 해시 | 조회 내용과 사용 방법 |
| --- | --- | --- |
| 통합현황 | `#overview` | 수집 상태와 마지막 갱신, 자산·장애·주의 수, 시험함 2랙, 트래픽과 최근 경보를 한 번에 확인합니다. 카드와 바로가기로 상세 화면에 진입합니다. |
| 네트워크 토폴로지 | `#topology` | 5G 접속, L3, 두 랙, 전원, IoT, 음성 중계 그룹의 시험 연결을 봅니다. 그룹 선택 시 상태별 수와 장애·주의 우선 자산이 표시됩니다. 평면/입체 전환과 확대·축소를 지원합니다. |
| 설비 현황 | `#facilities` | 장비 유형과 상태별 수량을 비교합니다. DU/RU·Core 등 확인되지 않은 실장비 수량과 공급사 수집 규격은 확인 항목으로 표시합니다. |
| 랙 실장도 | `#racks` | 랙별 U 위치, 서버 3대와 2대, 점유량과 장비 상태를 확인합니다. 전면·입체를 전환하고 장비를 선택하면 최근 CPU 또는 수집 상태가 표시됩니다. |
| 자산 인벤토리 | `#assets` | 시험 자산 339대의 ID·유형·상태를 검색하고 랙 위치와 가능한 서버 자원값을 확인합니다. |
| 트래픽 발생 | `#traffic` | 합성 주간 전송량과 서비스·PDCP·AIR의 시간별 추이를 비교합니다. 시간 구간을 바꿔 보기 범위를 조정합니다. |
| 호 설정 품질 | `#quality` | RRC·NR HO·DRB·PDU의 시험 차트와 저장한 HTTPS Probe의 서비스 도달성 이력을 확인합니다. 마스터·시안의 정의 미확정 지표는 공급사 확인 항목에 남깁니다. |
| 트래픽 처리 | `#processing` | GTP·PDCP·Ethernet 트래픽과 등록·인증·QoS Flow 처리 성공률을 비교합니다. 데이터는 합성 표본입니다. |
| 장애 발생 | `#alarms` | SIMUL에서 등급·관측 상태·인지 상태로 이력을 조회하고 상세 및 CSV를 확인합니다. 변경 권한이 있는 사용자는 활성 장애를 인지하고 메모를 남길 수 있습니다. |
| 설비 가용률 | `#availability` | 합성 30일 관측 구간을 기준으로 가용률·관측률·MTBF·MTTR 및 유형별 상태를 함께 확인합니다. |
| 서버 자원 | `#resources` | SIMUL에서 시험 자원별 순위를, REAL에서 등록된 Linux Agent의 실측 사용률·관측/수신 시각을 확인합니다. |
| 관리자 설정 | `#admin` | 응용서버별 JSON 연결 프로필을 편집·저장·내보내고, 수동 연결 시험과 마지막 자동 수집을 따로 확인합니다. **지표 출처·연동 분석**에서 KPI별 프로토콜·Agent·공급사 확인사항을 봅니다. |
| 개통 대시보드 | `#provisioning` | 시험 개통의 자원 보유·가용·점유와 작업 상태 요약을 확인하고 자원, 요청, 현황으로 이동합니다. |
| 통신 자원 | `#provisioning-resources` | **자원 관리**의 단말·SIM·번호·IP·모델·SIM 제작 탭에서 목록과 대역 점유를 확인합니다. CSV 등록·검토와 시험 제작 Input 파일을 처리합니다. |
| 개통·변경·해지 | `#provisioning-requests` | **요청 관리**의 개통·변경·해지 탭에서 요청을 등록하고 검토 결과를 저장한 뒤 승인 작업을 실행합니다. 응답 유실 등 결과 미확정은 기존 요청에서 상태를 대조합니다. |
| 개통 작업 현황 | `#provisioning-status` | **개통 현황**의 가입 현황과 작업 이력 탭에서 자원 할당·결과·이력을 비교하고 시험 CSV를 내보냅니다. |
| 운용 점검 | `#operations` | SIMUL에서 SQLite·수집·장애·개통 상태, 시나리오 전환, 진단 JSON을 제공합니다. REAL에서는 등록한 Agent의 관측 상태를 조회합니다. [LAB 운영서](docs/LAB-OPERATIONS.md) |
| Proxmox 가상화 | `#virtualization` | SIMUL에는 5개 시험 노드와 20개 게스트가 표시됩니다. REAL에는 승인된 클러스터 API가 반환한 노드·게스트를 표시합니다. |

자원 순위는 지표마다 독립 계산합니다. 시험 호 설정 성공률은 `sum(success) / sum(attempt)`를 사용합니다. 가용률은 정상과 장애로 관측된 구간에서, 관측률은 정비 제외 구간에서 따로 계산합니다. 가용성 화면의 30일 표본은 합성 시나리오입니다. 실제 가용성, SLA, MTTF를 산정하려면 추적 가능한 기간별 운영 기록이 필요합니다.

ERAB, SR(POD), REGI(DU), Mir MAC 등은 시안의 명칭을 유지하고 공급사 정의·계층·분모를 확인할 때까지 매핑 대기로 표시합니다. 세부 출처와 에이전트 설치 조건은 **관리자 설정 → 지표 출처·연동 분석**에 있습니다.

### 화면 캡처

각 화면의 상단 **화면 캡처**에서 현재 화면의 캡처 모드를 엽니다. 직접 열려면 `/?capture=1#racks`처럼 `capture=1` 뒤에 화면 해시를 붙입니다. 캡처 모드에 시험 데이터와 화면이 설명됩니다. 편집·실행 동작을 제외한 화면을 공유하고, 작업은 일반 화면에서 수행합니다. 캡처 모드는 LAB 표시 선택이며 제품 인증·권한 기능이 별도로 필요합니다. 클라우드 미리보기에서는 `/downloads/in-netdeck-screenshots.zip`으로 캡처 모음을 받을 수 있습니다.

[전체 캡처 34장과 설명](docs/SCREENSHOTS.md)

| SIMUL 통합현황 | REAL 통합현황 · 원천 미설정 |
| --- | --- |
| [![SIMUL 통합현황](docs/screenshots/current/01-simul-overview.png)](docs/screenshots/current/01-simul-overview.png) | [![REAL 통합현황](docs/screenshots/current/03-real-unconfigured-overview.png)](docs/screenshots/current/03-real-unconfigured-overview.png) |
| **장애 인지** | **HTTPS 서비스 응답 이력** |
| [![장애 인지](docs/screenshots/current/02-simul-alarms-acknowledgment.png)](docs/screenshots/current/02-simul-alarms-acknowledgment.png) | [![HTTPS 서비스 응답 이력](docs/screenshots/current/04-simul-probe-history.png)](docs/screenshots/current/04-simul-probe-history.png) |

<details>
<summary>개별 PNG 목록</summary>

| 범위 | 캡처 |
| --- | --- |
| 관제·구성 | [01 통합현황](docs/screenshots/01-overview.png) · [02 토폴로지](docs/screenshots/02-topology.png) · [03 설비 현황](docs/screenshots/03-facilities.png) · [04 랙 전면](docs/screenshots/04-racks.png) · [05 자산 인벤토리](docs/screenshots/05-assets.png) · [13 랙 입체](docs/screenshots/13-racks-3d.png) · [25 Redfish 하드웨어 상세](docs/screenshots/25-rack-redfish-detail.png) |
| 성능·장애 | [06 트래픽 발생](docs/screenshots/06-traffic.png) · [07 호 설정 품질](docs/screenshots/07-quality.png) · [08 트래픽 처리](docs/screenshots/08-processing.png) · [09 장애 발생](docs/screenshots/09-alarms.png) · [10 설비 가용률](docs/screenshots/10-availability.png) · [11 서버 자원](docs/screenshots/11-resources.png) |
| 설정·운용 | [12 서버 연결 프로필](docs/screenshots/12-admin-profiles.png) · [14 지표 출처](docs/screenshots/14-admin-source-matrix.png) · [15 연결 성공](docs/screenshots/15-admin-test-success.png) · [16 연결 실패](docs/screenshots/16-admin-test-failure.png) · [21 운용 점검](docs/screenshots/21-operations.png) · [30 선택형 LAB 로그인](docs/screenshots/30-local-login.png) |
| 개통 | [17 개통 대시보드](docs/screenshots/17-provisioning-overview.png) · [18 통신 자원](docs/screenshots/18-provisioning-resources.png) · [19 요청 관리](docs/screenshots/19-provisioning-requests.png) · [20 개통 작업 현황](docs/screenshots/20-provisioning-status.png) · [26 번호 점유](docs/screenshots/26-provisioning-number-pool.png) · [27 SIM 등록](docs/screenshots/27-provisioning-sim-registration.png) · [28 SIM 시험 제작](docs/screenshots/28-provisioning-sim-manufacturing.png) · [29 개통 작업 상세](docs/screenshots/29-provisioning-job-detail.png) |
| 가상화 | [22 Proxmox 가상화](docs/screenshots/22-virtualization.png) · [23 호스트별 게스트](docs/screenshots/23-proxmox-host-detail.png) · [24 Proxmox 모바일](docs/screenshots/24-proxmox-mobile.png) |

</details>

## 실행

Node.js 24 이상, npm과 PATH에서 실행 가능한 OpenSSL 3.x가 필요합니다. `npm ci`는 잠금파일의 의존성을 내려받습니다. 시험용 HTTPS의 로컬 CA와 서버 인증서는 실행 시 생성됩니다. 브라우저는 앱의 로컬 정적 파일을 이용합니다.

~~~bash
node --version
npm --version
openssl version
npm ci
NMS_BIND_HOST=127.0.0.1 npm start
~~~

실행 후 `http://localhost:3000/`에 접속합니다. 기본값은 별도의 앱 로그인 없이 실행하는 LAB입니다. 명시적으로 접근 설정을 지정하면 앱에 선택형 LAB 로그인을 활성화합니다. 위 로컬 명령은 웹 UI를 루프백에 바인딩합니다. 접근이 통제된 클라우드 미리보기에서는 웹 바인딩의 기본값 `0.0.0.0`을 사용합니다. 실행을 끝낼 때는 터미널에서 `Ctrl+C`를 누릅니다.

| 환경 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `NMS_BIND_HOST` | `0.0.0.0` | 웹 UI와 API의 바인딩 주소. 로컬 검증은 `127.0.0.1` 사용. |
| `PORT` | `3000` | 웹 UI와 조회·관리 API의 TCP 포트 |
| `EMULATOR_PORT` | `3001` | 루프백 HTTP 스냅샷과 시험 시나리오 |
| `REDFISH_PORT` | `3002` | 루프백 Redfish HTTPS TCP 포트 |
| `SNMP_PORT` | `3161` | 루프백 SNMPv3 UDP 포트, 1024–65535 |
| `HOST_AGENT_PORT` | `3445` | 루프백 합성 Host Agent HTTPS 수신 TCP 포트. |
| `SIM_HTTPS_PORT` | `3460` | 루프백 REST·가상화 API·HTTPS Probe 시험 서비스 포트. |
| `SIM_SYSLOG_PORT` | `3461` | 루프백 Syslog/TLS 시험 서비스 포트. |
| `SIM_SFTP_PORT` | `3462` | 루프백 읽기 전용 SFTP 시험 서비스 포트. |
| `NMS_HOST_AGENT_RECEIVER_CONFIG` | 미지정 | REAL Linux Agent HTTPS 수신 설정 파일. 미지정 시 수신 비활성. |
| `NMS_DATA_DIR` | 프로젝트 디렉터리의 `data/` | 스냅샷·장애·프로필·진단·시험 개통을 담은 `lab.sqlite` 디렉터리 |
| `NMS_PROXMOX_CONFIG` | 미지정 | 승인된 Proxmox 클러스터를 REAL로 조회하는 JSON 설정 파일. SIMUL 인벤토리는 별도로 유지. |
| `NMS_ACCESS_CONFIG` | 미지정 | 선택형 LAB 로그인과 `viewer`·`operator` 계정 설정 파일. |

포트를 바꿀 때는 관리자 화면에서 시험 기본값을 다시 적용한 뒤 프로필을 저장합니다. 저장 프로필의 엔드포인트가 현재 시험 리스너와 일치해야 통신합니다. 별도 DB와 포트로 시험 변경을 격리할 수 있습니다.

~~~bash
NMS_BIND_HOST=127.0.0.1 NMS_DATA_DIR="$(mktemp -d)" PORT=3300 EMULATOR_PORT=3301 \
  REDFISH_PORT=3302 SNMP_PORT=3261 HOST_AGENT_PORT=3447 \
  SIM_HTTPS_PORT=3463 SIM_SYSLOG_PORT=3464 SIM_SFTP_PORT=3465 npm start
~~~

LAB 데이터를 이관할 때는 먼저 앱을 정지하고 `NMS_DATA_DIR` 전체를 보존합니다. 별도의 비어 있는 데이터 디렉터리에 복사한 뒤 테스트 포트로 실행하여 프로필과 장애 목록을 확인합니다. 운영용 백업 자동화, 무중단 백업 정책 및 장애 복원 시험은 [LAB 운영서](docs/LAB-OPERATIONS.md)와 운영 준비 항목에 정리했습니다.

### 선택형 LAB 로그인

설정 파일을 생성할 때 터미널에 계정 이름과 역할, 비밀번호를 직접 입력합니다. 파일에는 비밀번호 해시를 기록하며 로컬의 코드를 배포할 때 저장소에 포함하지 않습니다.

~~~bash
access_dir="$(mktemp -d)"
node scripts/create-access-config.mjs "$access_dir/netdeck-access.json" --loopback-http
NMS_BIND_HOST=127.0.0.1 NMS_ACCESS_CONFIG="$access_dir/netdeck-access.json" npm start
~~~

브라우저에서 `http://localhost:3000/`에 접속하면 로그인 화면이 열립니다. `viewer`는 조회 전용이고 `operator`는 프로필과 시험 자원·개통 상태를 변경할 수 있습니다. 만료 또는 로그아웃된 세션은 서버에서 차단합니다. `--loopback-http`는 루프백 실습용입니다. HTTPS 진입점을 사용하는 환경에서는 옵션 없이 설정을 생성해 보안 쿠키를 사용합니다. 제품 수준의 조직·거점별 권한, SSO, MFA, 감사 정책은 운영 반입 조건으로 남아 있습니다.

### 운용 진단 JSON

**운용 점검**을 열어 SQLite 준비 상태와 스냅샷, Proxmox 수집, 활성 장애와 개통 대조 상태를 확인합니다. 프로필 설정을 변경하면 이전 버전의 마지막 성공을 현재 설정에 표시하지 않습니다. 표의 최근 시도·마지막 성공·실패 원인을 비교하고 상단의 우선 조치 안내를 따릅니다. **진단 JSON 내려받기**에는 상태·집계와 제한된 진단 코드가 포함됩니다. 대상 호스트 주소·작업 ID·자격증명은 같은 파일에서 제외됩니다.

### 클라우드 확인 사양과 권장 시작점

아래 클라우드와 초기 사양은 IN-NetDeck 관리 VM 기준입니다. 관리 대상인 Proxmox 물리 서버 5대의 사양은 별도 산정합니다. [이전 단기 조회 시험 조건과 범위](docs/PROGRESS.md#검증과-운영-의존성)

| 구분 | 실측한 이번 클라우드 개발 VM |
| --- | --- |
| 가상화·OS | KVM x86_64, Debian GNU/Linux 13, Linux 6.18.64 |
| CPU | AMD EPYC 9V74, 논리 CPU 5개 표시, cgroup CPU 할당량 4 vCPU 상당 |
| 메모리 | cgroup 한도 16 GiB |
| 저장공간 | 작업공간 오버레이 32 GiB, 확인 시점 가용 약 30 GiB |
| 실행 도구 | Node.js 24.22.3, npm 11.19.1, SQLite 3.54.1, OpenSSL 3.5.7, net-snmp 3.29.3, ssh2 1.17.0 |
| 검증 브라우저 | Chromium 156.0.8078.79 |

| 환경 | 초기 사양 | 검증 기준 |
| --- | --- | --- |
| 격리 LAB | 2 vCPU, RAM 4 GiB, 20 GiB | 합성 데이터와 작업 재현을 위한 초기 구성안입니다. |
| 고객 단일 노드 파일럿 | 4 vCPU, RAM 8 GiB, SSD 50 GiB | 초기 제안입니다. 현장 입력량과 보존 가정에 대해 24시간 연속 시험, SQLite/디스크 증가율과 응답 지연을 확인한 뒤 조정합니다. |
| Proxmox 물리 노드 5대 | 게스트 집계 후 결정 | 노드별 CPU·RAM 보장과 목표 오버커밋, 실제 VM/LXC 수·피크, HA 시 장애 노드의 대체 용량, 스토리지 IOPS·복제/백업, 네트워크를 따로 산정합니다. |
| 생산·이중화 | 현장 계측 후 결정 | 장비 수, 지표/초, 동시 작업, 보존·백업 공간과 장애영역을 수집합니다. 현재 Cloud 관리 VM은 Debian이고, Rocky Linux 9.9는 Agent의 컨테이너 실측 범위를 확인했습니다. |

## 서버별 프로필 설정과 시험

1. `/#admin`의 **서버 연결 프로필**에서 서버를 고릅니다.
2. **연동 프로토콜**을 선택합니다. **시험 기본값 적용**으로 현재 인스턴스의 주소·포트·경로·참조명을 채웁니다. HTTP 기본 프로필은 고정 위치를 사용합니다.
3. **수집 주기 (초)**, **타임아웃 (ms)**, 활성화 상태를 확인하고 **프로필 저장**을 누릅니다. 자격증명에는 아래 표의 참조명을 입력합니다.
4. **저장 프로필 연결 시험**을 누릅니다. 수동 시험은 연결 결과만 기록합니다. 다음 자동 수집에서는 같은 저장 프로필을 사용해 관제 표본을 갱신합니다.
5. **설정 JSON 보기**로 편집 값을 확인하고 **JSON 내보내기**로 전체 서버의 저장 설정을 내려받습니다. 프로필 단위의 동시 변경은 `revision`으로 검사합니다.

| 프로토콜 | LAB 기본 연결 정보 | 수집 범위 |
| --- | --- | --- |
| HTTP/JSON · `emulator-http` | `127.0.0.1:3001`, `/snapshot`, 참조명 비어 있음 | 시험 인벤토리·현재 상태·자원 표본과 시나리오 |
| Redfish/HTTPS · `redfish` | `127.0.0.1:3002`, `/redfish/v1/Systems`, `lab/redfish` | 읽기 전용 ComputerSystem 건강·전원 상태, 물리 메모리 용량·프로세서 수. OS 사용률은 미수집. |
| SNMPv3 authPriv · `snmp-v3` | `127.0.0.1:3161/udp`, 경로 비어 있음, `lab/snmpv3` | 시험 MIB GET, SHA-256 인증·AES 프라이버시, 상태·자원·속도. 문서용 PEN 32473 사용. |
| Host Agent/HTTPS · `agent-https` | `127.0.0.1:3445`, `/v1/telemetry`, `lab-host-agent-token` | 합성 송신기가 검증된 TLS·서버별 임시 Bearer로 푸시. 수신기가 서버 ID·표본 ID·지표 범위 검사. |
| REST/HTTPS · `rest-https` | `127.0.0.1:3460`, `/sim/v1/servers`, `sim/rest-https` | 시험 JSON으로 호스트 자원과 트래픽 조회. |
| 가상화 API · `virtualization-api` | `127.0.0.1:3460`, `/sim/v1/virtualization/hosts`, `sim/virtualization-api` | 범용 가상 호스트 상태와 시험 게스트 집계. Proxmox 클러스터 어댑터와 별도. |
| HTTPS 품질 Probe · `probe-https` | `127.0.0.1:3460`, `/sim/v1/probe`, `sim/probe-https` | HTTPS HEAD 연결·응답 경과시간, HTTP 상태와 가용 여부. |
| Syslog/TLS · `syslog-tls` | `127.0.0.1:3461`, 경로 비어 있음, `simul/syslog-tls` | RFC 5424 상태 이벤트를 RFC 5425 TLS 프레이밍으로 수신. |
| SFTP · `sftp` | `127.0.0.1:3462`, `/telemetry/snapshot.json`, `simul/sftp` | 고정 호스트 키 검증 후 시험 JSON 1개를 읽기 전용으로 조회. |

Redfish는 `/redfish/v1/Systems/SRV-01`처럼 선택한 서버에 맞는 멤버 경로도 지원합니다. 시험 수집기는 서비스별 루프백 주소·포트·경로를 검사합니다. 표에 있는 참조명은 시험용이며, SIMUL의 프로필에서 외부 주소로 수집을 시작하지 않습니다.

Redfish·SNMPv3·Host Agent의 시험 자격증명 참조명은 실행 중 생성한 임시 비밀을 가리킵니다. 내보내기와 관리자 응답에는 참조명만 포함합니다. 비활성 또는 실패 프로필의 지표는 미수집으로 표시합니다. 미수집 상태에서 활성 장애를 유지하고, 이후 정상 표본을 받으면 해제로 기록합니다.

아래는 최초 저장 전 `SRV-01`의 Redfish 프로필 예시입니다. 이후 저장에서는 API에서 조회한 현재 `revision`을 사용합니다.

~~~json
{
  "protocol": "redfish",
  "host": "127.0.0.1",
  "port": 3002,
  "path": "/redfish/v1/Systems",
  "intervalSeconds": 15,
  "timeoutMs": 3000,
  "credentialRef": "lab/redfish",
  "enabled": true,
  "revision": 0
}
~~~

### 내부 API와 재현 예시

| 요청 | 동작 |
| --- | --- |
| `GET /api/dashboard` | 최근 스냅샷, 장애 이력 최대 100건 및 수집 오류 여부 |
| `GET /api/admin/profiles` | 지원 프로토콜, 서버별 설정, 현재 버전의 수동 시험·자동 수집 결과 |
| `PUT /api/admin/profiles/{serverId}` | JSON 프로필 저장. 현재 `revision`이 필요하며 충돌 시 409 응답. |
| `POST /api/admin/profiles/{serverId}/test` | `{"revision":0}` 형태로 저장한 버전을 시험. 프로토콜 실패는 `test.status`와 `test.code`에 표시. |
| `GET /api/admin/profiles/export` | `schemaVersion`과 `dataset: "lab"`을 포함한 JSON 내보내기 |
| `GET /api/operations` · `GET /healthz` | 운용 점검은 저장소·활성 장애·수집 상태/마지막 성공·개통 상태를 제공합니다. 헬스 조회는 준비 상태를 반환합니다. |
| `GET /api/session` · `POST /api/login` · `POST /api/logout` | 선택형 LAB 로그인 사용 시 세션 조회, 로그인·로그아웃을 처리합니다. |
| `GET /api/mode?mode=REAL` | 선택 모드와 설정된 실측 원천 여부. |
| `GET /api/virtualization?mode=REAL` | 승인 Proxmox의 호스트·게스트, 최근 확인·오류 상태. `mode=SIMUL` 또는 모드 생략 시 시험 원천. |
| `GET /api/real/hosts?mode=REAL` | 실측 Agent의 호스트별 최신 관측·수신 상태. |
| `POST /api/alarms/{id}/ack` | SIMUL에서 활성 장애의 인지 등록. 선택 `note`는 한 줄, 최대 300자. |
| `GET /api/sim/scenario?mode=SIMUL` · `PUT /api/sim/scenario?mode=SIMUL` | SIMUL 운영 시나리오 조회·전환. 전환은 변경 권한이 필요합니다. |
| `GET /api/probe-history?mode=SIMUL` · `GET /api/probe-history/export?mode=SIMUL` | 시험 HTTPS Probe 이력·집계 또는 필터링된 JSON. `serverId`, UTC `from`·`to`, `limit` 1–1,000을 지원합니다. |
| `GET /api/provisioning/resources` | 개통용 시험 자원, 모델, 번호/IP 풀 및 제작 상태 |
| `GET /api/provisioning/jobs` | 시험 작업과 가입 현황 요약 |
| `POST /api/provisioning/jobs` | 시험 개통·변경·해지 요청 생성과 자원 예약 |
| `POST /api/provisioning/jobs/{id}/review` · `/execute` · `/reconcile` | 승인·반려, 시험 Core 전송, 미확정 상태 조회 대조 |

~~~bash
curl -fsS http://127.0.0.1:3000/api/dashboard
curl -fsS http://127.0.0.1:3000/api/admin/profiles
~~~

기본 시험 프로필에서 아래 명령으로 장애·주의 상태를 변경할 수 있습니다. 정상 상태가 다음 유효 표본에 반영되면 해제 이력이 표시됩니다. `demo`로 되돌리면 새 발생 이력이 기록됩니다.

~~~bash
curl -fsS -X PUT 'http://127.0.0.1:3001/scenario?mode=normal'
# 다음 수집 후 장애 화면 또는 GET /api/dashboard에서 확인
curl -fsS -X PUT 'http://127.0.0.1:3001/scenario?mode=demo'
~~~

## 구성과 데이터 출처

~~~mermaid
flowchart LR
    HTTP[HTTP 시험 스냅샷] --> Collector[Collector]
    BMC[Redfish HTTPS 시험 BMC] --> Collector
    SNMP[SNMPv3 시험 MIB] --> Collector
    Agent[합성 Host Agent] -- HTTPS push --> Collector
    Collector --> SQLite[(SQLite LAB)]
    PVE[Proxmox 조회 API] --> API
    Core[시험 개통 Core] <-->|전송과 상태 대조| Jobs[개통 작업]
    Jobs --> SQLite
    API <--> Jobs
    SQLite --> API[조회·설정 API]
    API --> Browser[웹 관제·관리 화면]
    Browser -- JSON 설정·시험 --> API
~~~

현재 프로세스에서 API, Collector, 시험 서비스가 실행됩니다. Collector는 유효한 시험 표본을 자산 상태로 반영하고, 같은 장애 상태가 이어지면 이력을 중복 생성하지 않습니다. SQLite가 스냅샷·장애·프로필과 최신 진단을 보존합니다. 수집 스케줄은 기본 5초 재호출 간격과 서버별 주기를 함께 적용합니다. 연결 결과가 저장될 때 현재 프로필의 버전을 재검사합니다.

구현은 Node.js 24, SQLite, 브라우저 JavaScript, CSS 3D·Canvas·SVG를 사용합니다. 런타임 의존성 `net-snmp`, `ssh2`와 전이 의존성은 잠금파일에 고정돼 있습니다. 마스터 문서의 ASP.NET Core, PostgreSQL, 분리형 Collector·Agent 및 Rocky Linux 운영 구성은 제품화 때 검토합니다.

| 모듈 | 기능 |
| --- | --- |
| [server.mjs](server.mjs), [lab-collection.mjs](lab-collection.mjs) | 웹/API, 수집 주기, 표본 정규화, 상태·장애 반영 |
| [admin-api.mjs](admin-api.mjs), [public/admin.js](public/admin.js) | JSON 연결 설정, 버전 충돌 검사, 진단 결과, 출처 분석 |
| [provisioning-resources.mjs](provisioning-resources.mjs), [provisioning-jobs.mjs](provisioning-jobs.mjs), [provisioning-core.mjs](provisioning-core.mjs) | 시험 통신 자원·CSV·승인, 작업 상태와 예약, 로컬 Core |
| [proxmox.mjs](proxmox.mjs), [public/virtualization.js](public/virtualization.js) | 승인된 단일 클러스터의 자원 GET과 노드·게스트 화면 |
| [public/operations.js](public/operations.js), [scripts/lab-backup.mjs](scripts/lab-backup.mjs) | 운용 조회·우선 조치·진단 JSON, LAB SQLite 백업·복원 점검 |
| [access-control.mjs](access-control.mjs), [scripts/create-access-config.mjs](scripts/create-access-config.mjs) | 선택형 LAB 로그인·역할 정책, 로컬 접근 설정 생성 |
| [emulator.mjs](emulator.mjs), [metric-fixtures.mjs](metric-fixtures.mjs) | 합성 인벤토리·KPI·주간·가용성 시나리오 |
| [redfish-lab.mjs](redfish-lab.mjs), [snmp-lab.mjs](snmp-lab.mjs), [host-agent-lab.mjs](host-agent-lab.mjs) | 프로토콜 시험 서비스와 수집 로직 |
| [public/structure.js](public/structure.js), [public/metrics.js](public/metrics.js) | 토폴로지·랙과 설비·트래픽·가용성·자원 화면 |

첨부 **Smartship_NMS_Development_Prompt_v1.0.md** §3.2·3.3의 수집 후보·지원상태, §5.3의 계산 규칙, §6의 화면, §9의 시험, §12의 통과 조건, 부록 B·C의 KPI 및 공급사 확인사항을 참고했습니다. S1 통합관제는 마스터 문서의 추적목록을 참고했고, 첨부 S2 개통 운용자지침서는 실제 PDF p8–25의 업무 화면과 p26–31의 운영절차를 확인했습니다. S3 스크린샷은 정보 구성을 참고했습니다. 실제 실장·장비 수량·측정값은 인수자료가 필요합니다.

- Redfish는 DMTF 표준과 공급사 BMC 지원표를 확인합니다. [DMTF Redfish](https://www.dmtf.org/standards/redfish)
- SNMPv3는 USM 인증·프라이버시와 벤더 MIB 지원범위를 확인합니다. [RFC 3414](https://www.rfc-editor.org/rfc/rfc3414) · [RFC 7860](https://www.rfc-editor.org/rfc/rfc7860) · [RFC 3826](https://www.rfc-editor.org/rfc/rfc3826)
- 5G KPI는 관리 측정 정의와 공급사 EMS의 지표·필드·분모를 대조합니다. [3GPP TS 28.552](https://www.3gpp.org/dynareport/28552.htm)

## Proxmox 5개 물리 노드와 게스트 조회

**SIMUL → Proxmox 가상화**에서 시험 물리 노드 5대와 게스트 20개(QEMU VM 15개, LXC 5개)를 표시합니다. 실환경의 범위는 등록한 Proxmox 클러스터에서 조회 전용 API 토큰에 보이는 게스트입니다. 독립 클러스터나 단독 노드를 자동으로 찾는 기능은 별도의 등록 방식이 필요합니다.

실기기 연동을 시험하려면 클러스터 관리자에게 승인된 HTTPS 엔드포인트, 인증서 신뢰 정보, 노드·게스트 읽기 범위가 포함된 API 토큰과 분리된 토큰 비밀 파일을 받습니다. 클러스터 정책에 맞는 최소 조회 권한을 적용합니다. `PVEAuditor` 역할은 검토 가능한 읽기 권한 예시입니다. 토큰 특권 분리를 사용하면 사용자와 토큰 모두에 필요한 ACL이 적용돼야 합니다.

`NMS_PROXMOX_CONFIG`에 아래 JSON 파일의 경로를 지정해 앱을 기동한 뒤 **REAL → Proxmox 가상화**를 엽니다. 호스트·포트는 `endpoint`에만 입력합니다. 비밀 값은 JSON이나 스크린샷에 옮기지 않고 `tokenSecretFile`이 가리키는 보호된 파일을 사용합니다. 인증서가 운영체제 신뢰 저장소에 있으면 `caFile`을 생략합니다.

~~~json
{
  "endpoint": "https://pve-cluster.example.test:8006",
  "tokenId": "monitor@pve!inventory",
  "tokenSecretFile": "./pve-token.secret",
  "caFile": "./pve-ca.pem"
}
~~~

상대 파일 경로는 설정 파일의 디렉터리 기준입니다. 프로필 옵션의 **가상화 API / HTTPS**는 SIMUL의 범용 시험 수집이며, Proxmox 클러스터 REAL 조회는 위 별도 연결 파일을 사용합니다. 조회는 `GET /api2/json/cluster/resources?type=node`와 `?type=vm`으로 제한됩니다. 실환경 설정에 오류가 나면 해당 출처의 오류 또는 캐시된 지연 상태로 표시합니다.

호스트와 게스트의 CPU·메모리·디스크 값은 Proxmox가 보고한 자원입니다. 네트워크 I/O는 API가 제공한 누적 카운터입니다. 게스트 안의 프로세스, mount별 실제 사용량, 앱 상태는 승인된 게스트 Agent나 서비스 지표를 별도로 수집해야 합니다. 실제 모델·게스트 수·권한·CA·부하 적합성은 운영 환경에서 확인합니다. [Proxmox VE API](https://pve.proxmox.com/wiki/Proxmox_VE_API) · [Proxmox VE 사용자 관리](https://pve.proxmox.com/pve-docs/chapter-pveum.html)

## Linux Host Agent 실측 연동

SIMUL의 합성 Host Agent 푸시와 별도로, 실제 Linux 호스트에서 CPU·메모리·파일시스템·NIC의 관측값을 수집할 수 있습니다. CPU와 NIC 속도는 연속 표본의 차이를 사용합니다. 설정에 포함한 프로세스 이름은 개수·RSS만 집계합니다. 수신한 측정값의 범위와 호스트별 자격증명을 확인하고, 최신 관측·수신 시각을 REAL에 표시합니다.

1. 수신기 인증서·개인 키와 호스트별 토큰 파일을 승인된 위치에 둡니다. 토큰 원문과 TLS 개인 키는 설정 JSON·저장소에 넣지 않습니다.
2. 수신기의 설정 경로를 `NMS_HOST_AGENT_RECEIVER_CONFIG`로 전달해 IN-NetDeck을 기동합니다. 묶음 계측 검증은 관리망과 자격증명 승인을 먼저 받습니다.
3. 각 Linux 호스트에서 송신기 설정 파일을 준비하고 `node scripts/host-agent.mjs /approved/send.json`으로 기동합니다. 자체 CA 환경에서는 송신기 `caFile`에 검증할 CA 파일을 지정합니다.
4. **REAL → 서버 자원**에서 등록 호스트, 수집 상태, CPU·메모리·디스크·NIC, 관측·수신 시각을 확인합니다. 표본이 없는 호스트의 수집은 대기로 표시됩니다.

수신기 설정 예시입니다. 주소와 최고 허용 범위는 현장 접근 정책에 맞춥니다. 예시의 루프백 바인딩은 같은 호스트에서 재현할 때 사용합니다.

~~~json
{
  "host": "127.0.0.1",
  "port": 3446,
  "certFile": "./receiver.pem",
  "keyFile": "./receiver-key.pem",
  "agents": [{ "serverId": "host-01", "tokenFile": "./host-01.token" }],
  "staleAfterSeconds": 60
}
~~~

같은 호스트에서 시험할 때의 송신기 예시입니다. 상대 파일 경로는 해당 설정 파일의 위치 기준입니다.

~~~json
{
  "serverId": "host-01",
  "endpoint": "https://127.0.0.1:3446/v1/host-telemetry",
  "tokenFile": "./host-01.token",
  "caFile": "./ca.pem",
  "mounts": [{ "path": "/", "label": "root" }],
  "intervalSeconds": 15
}
~~~

`interfaceNames`와 `processNames`에 관측할 이름만 지정합니다. `queueFile`을 지정하면 송신 대기 표본을 제한된 로컬 파일에 보존합니다. `queueLimit` 기본값은 100개입니다. 호스트별 최소 권한·토큰 회전/폐기, Rocky 설치 및 현장 단절·보존 정책에 따른 동작은 운영 승인에서 확인합니다.

Rocky Linux 9.9 컨테이너에서 실제 `/proc`, 마운트·NIC의 계측, 루프백 HTTPS 수신과 송신 대기 파일의 재전송 경로를 확인했습니다. 독립 Rocky 호스트의 서비스 설치·업데이트·철회와 운영망 검증은 별도 인수 항목입니다.

## SIMUL 운용 시나리오와 장애 이력

**SIMUL → 운용 점검**의 **운영 시나리오**에서 **정상 운영** 또는 **장애 상황**을 선택합니다. 변경 권한이 있는 사용자만 선택할 수 있습니다. 같은 인스턴스의 시험 수집에 다음 주기부터 적용되며 프로세스를 재기동하면 장애 상황으로 시작합니다.

**SIMUL → 장애 발생**에서 등급·관측 상태·인지 상태를 선택하고 **상세**를 엽니다. 활성 상태인 미인지 이력에서 **인지 등록**을 누르면 인지 시각·운용자·선택 메모가 기록됩니다. 관측 상태·해제 시각은 실제 수집 상태 전이를 따릅니다. **조회 결과 CSV**에는 현재 필터가 적용되며 인지 기록을 포함합니다. 조회 전용과 캡처 모드의 동작은 조회·내보내기 범위입니다.

### HTTPS Probe 서비스 도달성 이력

1. **SIMUL → 관리자 설정 → 서버 연결 프로필**에서 해당 서버를 선택합니다. **HTTPS 품질 Probe**에 시험 기본값을 적용한 뒤 프로필을 저장합니다.
2. 자동 수집이 실행된 뒤 **호 설정 품질 → 서비스 응답 이력**을 엽니다. **기간**은 최근 1시간·24시간·7일 중 선택하고, **서버**로 대상을 좁힙니다.
3. HTTP 204(가용), 503(사용 불가), 시간 초과, 수집 오류를 구분해 확인합니다. 가용률은 HTTP 응답 중 204인 비율입니다. HEAD의 연결·응답 소요 시간은 API 집계에서 평균과 p95를 확인할 수 있습니다.
4. **표시 행 CSV**로 현재 표의 최근 100건까지 저장합니다. JSON 내보내기 API는 같은 필터에 최대 1,000건을 반환합니다. 화면 집계는 선택 범위의 보존 기록 전체를 사용합니다.

이력에는 저장한 SIMUL 프로필의 자동 수집 결과를 최근 7일 이내, 전체 최대 10,000건 보존합니다. 5G 무선 지표와 위치 기반 품질 통계·지도는 승인된 현장 원천 확인이 필요합니다.

## 시험 개통 흐름

1. **개통관리 → 통신 자원**에서 시험 단말·SIM과 가용 번호/IP 풀을 확인합니다. 모델을 만들거나 CSV 양식을 내려받아 시험 자원을 검증·등록한 뒤 승인 또는 반려합니다. 업로드 한도는 CSV 16 KiB, 100행입니다.
2. **개통·변경·해지**에서 개통·변경·해지의 대상을 선택하고 요청을 제출합니다. 요청·검토·실행이 각 단계에서 상태로 기록됩니다.
3. **개통 작업 현황**에서 가입 상태와 요청 이력을 확인합니다. Core 응답이 유실되면 작업이 결과 미확정으로 남습니다. **개통·변경·해지**로 이동해 기존 요청의 **결과 대조**를 누르면 시험 Core에 저장된 상태를 조회합니다. 해지 성공을 확인한 뒤 할당 자원을 회수합니다.
4. **운용 점검**에서 공용 DB와 수집·작업 상태를 확인합니다. 재기동 전에 진행 중 작업과 최신 상태를 기록하고, 재기동 후 같은 DB에서 다시 대조합니다. [LAB 운영서](docs/LAB-OPERATIONS.md)

개통 요청과 자원은 시험 Core 및 시험 도메인에 한정됩니다. 사용자가 보는 역할 구분과 운영 제품의 로그인·RBAC·승인자 권한 분리는 별도 검증이 필요합니다. 제조사 서버, 실가입자 식별자, 인증키, SIM 등록 비밀을 사용하기 전에 서비스별 현장 계약·권한과 보안 정책을 확보해야 합니다.

## 검증 범위

`npm test`로 회귀 및 통합 검증을 실행합니다. 이번에 추가한 동작, 확인한 결과와 미검증 범위는 [개발 진척표의 기능 증빙](docs/PROGRESS.md#이번-구현의-기능-증빙)에서 확인합니다. 전체 실행 결과는 [검증과 운영 의존성](docs/PROGRESS.md#검증과-운영-의존성)에 한 번 집계합니다.

## 운영 반입 전 남은 작업

조건을 모두 확인한 항목만 운영 반입 기준을 충족합니다. 현재 **0/8개 충족**입니다. 아래 조건에는 설치·연동·운영 인수, 보안 및 현장 부하 증빙을 포함합니다.

| 항목 | 진척률 | 확인 조건 |
| --- | ---: | --- |
| 01 확정 자산·공급사 계약 | `1/4` · **25%** | ✓ 시험 인벤토리·연동 출처표 · ○ 실제 2랙 실장·망 도면 · ○ 장비·EMS 계약/MIB·키 정책 승인 · ○ 실제 자산 원장 증빙 |
| 02 Collector 실장비 적합성 | `1/4` · **25%** | ✓ SIMUL 통신 9종·오류 증빙 · ○ 방화벽·시간·운영 계정/CA 확정 · ○ 실장비 카운터·재시도·실장 검증 · ○ 공급사 환경 인수 |
| 03 호스트 Agent·품질 Probe | `1/4` · **25%** | ✓ 시험 푸시 및 Linux 실측 송신·수신, Rocky 컨테이너 결과 포함 · ○ 운영 Rocky 설치·업데이트·철회 · ○ 승인 품질 위치·임계·부하 시험 · ○ 내구 큐·단절 현장 결과 |
| 04 운영 인증·감사 | `2/4` · **50%** | ✓ LAB 설정 입력·요청 출처 차단 · ✓ 선택형 역할·세션 시험 · ○ MFA·감사 보존·운영/LAB 격리 · ○ K-RMF 검토 및 승인 |
| 05 관제·개통 업무 인수 | `1/4` · **25%** | ✓ 요구별 추적표와 개통 LAB 실행 · ○ 관제 CRUD·알람·보고서 인수 · ○ 개통 권한·개인정보·실 Core 인수 · ○ M/P 전수 검증 |
| 06 배포·공급망 | `1/4` · **25%** | ✓ 잠금 의존성과 LAB 실행·복원 · ○ Rocky 운영 빌드·TLS·비밀관리 · ○ SBOM·반입·취약점 검토 · ○ 배포/롤백 승인 |
| 07 보존·백업·이중화 | `1/4` · **25%** | ✓ WAL LAB 백업·복원 확인 · ○ 운영 보존·용량·백업 자동화 · ○ 랙 장애영역·fencing·quorum 시험 · ○ RPO/RTO·운영 복구 승인 |
| 08 성능·장시간·현장 승인 | `1/4` · **25%** | ✓ 단기 LAB 조건부 조회 측정 · ○ 실제 입력량과 burst·24시간 soak · ○ 장비·에이전트·저장량 운영 검증 · ○ 현장 운용자 인수 |

### 반입 항목별 확인 내용

| 순서 | 운영 조건 | 필요한 작업 및 증빙 |
| --- | --- | --- |
| 1 | 확정 인벤토리·수집 계약 | 2랙의 실제 U·전원·망 배선과 승인 BOM, 장비·EMS 모델/펌웨어, 인증·권한, SNMPv3 MIB/OID, Redfish 스키마, REST/OpenAPI·파일 표본, 라이선스를 확보하고 항목별 지원표를 작성합니다. |
| 2 | 실장비 Collector 적합성 | 승인된 망과 대상·포트 허용 목록, 방화벽·DNS·시각 동기, TLS 신뢰/회전, 운영 비밀 저장소, 최소 권한, 오류·재시도·내구 큐·중복처리와 실제 지표 매핑을 검증합니다. |
| 3 | 호스트 Agent·품질 Probe 운영 | Rocky Linux 설치·업데이트·철회, 최소 권한·서버별 신원, disk/mount·NIC·프로세스 수집, 단절·스풀·재전송, 승인된 측정 지점·대상·부하·측정 정의를 확인합니다. |
| 4 | 운영 인증·승인·감사 | 로그인·초기 관리자·RBAC/사이트범위·세션 철회·MFA·잠금, 변경 승인과 감사 보존·무결성, 운영과 LAB 경로·데이터 분리, K-RMF 통제-시험 추적 증빙과 책임자 승인을 적용합니다. |
| 5 | 관제·개통 전체 인수 | M01–M44, P01–P15를 설계·코드·시험에 연결하고, 인벤토리 편집, 임계치·ACK·보고, 개통 권한·승인·재조정·중복 방지·민감정보 처리를 구현 및 검증합니다. |
| 6 | 설치·배포·공급망 | Rocky Linux 배포, TLS 진입점, DB 마이그레이션과 백업 권한, 패키지·이미지 재현 빌드, SBOM·라이선스·취약점 검토, 반입·업데이트·롤백 경로를 검증합니다. |
| 7 | 데이터 보존·백업·이중화 | 이력 보존·파티션·용량, 자동 백업과 복원 실측, RPO/RTO, 랙 간 전원·망·스토리지 장애영역, quorum/witness·fencing·생존 용량과 운영 경보를 설계하고 시험합니다. |
| 8 | 성능·장시간·현장 승인 | baseline·burst·retention·24시간 soak, API/경보 지연·유실·저장량·Agent 자원량, 실장비 모델별 적합성, 현장 장애 시나리오 및 운용자 인수 결과를 남깁니다. |

공급사에 요청할 때는 확정 장비와 배치에 맞춰 관리 API/MIB 접근 승인·권한, 지표 사전과 오류·알람 원문, 시험 장비와 펌웨어, 이용 조건을 연결합니다. 시험 MIB와 내부 JSON 계약을 공급사 연동 계약으로 교체할 때는 변경 범위와 출처를 함께 기록합니다.
