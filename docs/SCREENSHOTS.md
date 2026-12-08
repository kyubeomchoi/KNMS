# IN-NetDeck 화면 갤러리

18개 메뉴의 기존 PNG 30장과 이번 버전의 모드·장애·품질 화면 PNG 4장을 수록했습니다. SIMUL 캡처는 시뮬레이션 데이터이며 REAL 캡처는 원천을 등록하기 전의 상태입니다. 이미지를 선택하면 해당 원본 PNG가 열립니다.

[README 및 화면 설명](../README.md#화면) · [개발 진척표](PROGRESS.md) · [LAB 운영서](LAB-OPERATIONS.md)

웹에서 같은 화면을 열려면 페이지 상단 **화면 캡처**를 누르거나 `/?capture=1#racks`처럼 해당 메뉴 해시를 지정합니다. 캡처 모드에서는 조회 상태와 화면 설명이 표시됩니다. 클라우드 미리보기의 일괄 다운로드 경로는 `/downloads/in-netdeck-screenshots.zip`입니다.

## 최신 REAL · SIMUL 화면

| 메뉴 | 캡처에서 확인할 내용 |
| --- | --- |
| [SIMUL 통합현황](screenshots/current/01-simul-overview.png) | 우측 상단에 활성 SIMUL 모드와 339개 자산, 두 랙, 트래픽과 장애를 표시합니다. |
| [SIMUL 장애 발생](screenshots/current/02-simul-alarms-acknowledgment.png) | 관측과 인지 상태를 별도로 필터링하고 장애 시각·운용자·메모를 확인합니다. |
| [REAL 통합현황 · 원천 미설정](screenshots/current/03-real-unconfigured-overview.png) | 수신기가 등록되기 전의 상태와 접근할 수 있는 메뉴를 표시합니다. |
| [SIMUL HTTPS 서비스 응답 이력](screenshots/current/04-simul-probe-history.png) | 호 설정 품질에서 Probe의 관측 시각, HTTP 상태와 응답 시간을 조회합니다. |

## 관제·구성

### 01 통합현황

시험 자산 339대, 두 랙, 최근 장애와 트래픽 요약.

[![01 통합현황 화면](screenshots/01-overview.png)](screenshots/01-overview.png)

### 02 네트워크 토폴로지

시험 논리 연결과 선택 그룹의 자산·장애 상태.

[![02 네트워크 토폴로지 화면](screenshots/02-topology.png)](screenshots/02-topology.png)

### 03 설비 현황

시험 자산을 유형·상태별 집계하고 연동 확인 항목을 표시.

[![03 설비 현황 화면](screenshots/03-facilities.png)](screenshots/03-facilities.png)

### 04 랙 전면도

42U 랙 2개와 서버 3대·2대의 U 위치 및 장비 상세.

[![04 랙 전면도 화면](screenshots/04-racks.png)](screenshots/04-racks.png)

### 05 자산 인벤토리

339대 시험 자산의 ID·유형·상태·랙 검색 화면.

[![05 자산 인벤토리 화면](screenshots/05-assets.png)](screenshots/05-assets.png)

### 13 랙 입체 보기

두 랙의 입체 표현과 선택한 서버의 자원 상태.

[![13 랙 입체 보기 화면](screenshots/13-racks-3d.png)](screenshots/13-racks-3d.png)

### 25 Redfish 하드웨어 상세

선택한 서버의 BMC 건강·전원과 물리 하드웨어 정보.

[![25 Redfish 하드웨어 상세 화면](screenshots/25-rack-redfish-detail.png)](screenshots/25-rack-redfish-detail.png)

## 성능·장애

### 06 트래픽 발생

주간 전송량과 서비스·PDCP·AIR 합성 추이.

[![06 트래픽 발생 화면](screenshots/06-traffic.png)](screenshots/06-traffic.png)

### 07 호 설정 품질

RRC·HO·DRB·PDU 절차별 시도와 성공률.

[![07 호 설정 품질 화면](screenshots/07-quality.png)](screenshots/07-quality.png)

### 08 트래픽 처리

GTP·PDCP·Ethernet 트래픽과 처리 성공률.

[![08 트래픽 처리 화면](screenshots/08-processing.png)](screenshots/08-processing.png)

### 09 장애 발생

활성 장애·주의·해제 시각과 설비 유형별 이력.

[![09 장애 발생 화면](screenshots/09-alarms.png)](screenshots/09-alarms.png)

### 10 설비 가용률

합성 30일 표본의 가용률·관측률·MTBF·MTTR.

[![10 설비 가용률 화면](screenshots/10-availability.png)](screenshots/10-availability.png)

### 11 서버 자원

CPU·메모리·디스크·네트워크 I/O별 순위 및 결측 처리.

[![11 서버 자원 화면](screenshots/11-resources.png)](screenshots/11-resources.png)

## 수집 설정·운용

### 12 서버 연결 프로필

서버별 프로토콜·포트·자격증명 참조와 JSON 설정.

[![12 서버 연결 프로필 화면](screenshots/12-admin-profiles.png)](screenshots/12-admin-profiles.png)

### 14 지표 출처와 연동 분석

현황 지표의 원천, Agent 요구, 수집 후보와 공급사 확인 항목.

[![14 지표 출처와 연동 분석 화면](screenshots/14-admin-source-matrix.png)](screenshots/14-admin-source-matrix.png)

### 15 수동 연결 성공

시험 어댑터의 수동 연결 성공과 최근 자동 수집 결과.

[![15 수동 연결 성공 화면](screenshots/15-admin-test-success.png)](screenshots/15-admin-test-success.png)

### 16 수동 연결 실패

격리된 LAB에서 잘못된 시험 연결 설정으로 재현한 실패.

[![16 수동 연결 실패 화면](screenshots/16-admin-test-failure.png)](screenshots/16-admin-test-failure.png)

### 21 운용 점검

SQLite·수집·Proxmox·개통 상태, 마지막 성공/실패, 우선 조치와 진단 JSON.

[![21 운용 점검 화면](screenshots/21-operations.png)](screenshots/21-operations.png)

### 30 선택형 LAB 로그인

격리된 LAB에서 접근 설정을 활성화했을 때 표시하는 화면입니다. viewer는 조회하고 operator는 설정과 개통 작업을 변경합니다.

[![30 선택형 LAB 로그인 화면](screenshots/30-local-login.png)](screenshots/30-local-login.png)

## 개통

### 17 개통 대시보드

시험 자원 점유, 월별 접수 추이와 작업 진행 현황.

[![17 개통 대시보드 화면](screenshots/17-provisioning-overview.png)](screenshots/17-provisioning-overview.png)

### 18 통신 자원

단말·SIM·번호·IP·모델·SIM 제작 탭과 자원 목록.

[![18 통신 자원 화면](screenshots/18-provisioning-resources.png)](screenshots/18-provisioning-resources.png)

### 19 개통·변경·해지

요청 유형과 상태별 작업 목록.

[![19 개통·변경·해지 화면](screenshots/19-provisioning-requests.png)](screenshots/19-provisioning-requests.png)

### 20 개통 작업 현황

시험 가입의 자원 할당과 가입 상태.

[![20 개통 작업 현황 화면](screenshots/20-provisioning-status.png)](screenshots/20-provisioning-status.png)

### 26 번호 대역 점유

번호 대역별 할당·예약·미할당 상태와 개별 번호 점유 지도.

[![26 번호 대역 점유 화면](screenshots/26-provisioning-number-pool.png)](screenshots/26-provisioning-number-pool.png)

### 27 SIM 등록

합성 SIM 자원의 승인 대기·가용 상태와 목록.

[![27 SIM 등록 화면](screenshots/27-provisioning-sim-registration.png)](screenshots/27-provisioning-sim-registration.png)

### 28 SIM 시험 제작

제작 의뢰·확정·완료 상태와 시험 Input CSV.

[![28 SIM 시험 제작 화면](screenshots/28-provisioning-sim-manufacturing.png)](screenshots/28-provisioning-sim-manufacturing.png)

### 29 개통 작업 상세

선택한 요청의 단계별 이력과 결과, 자원 변경 정보.

[![29 개통 작업 상세 화면](screenshots/29-provisioning-job-detail.png)](screenshots/29-provisioning-job-detail.png)

## 가상화

### 22 Proxmox 가상화

시험 클러스터의 물리 노드 5대와 게스트 20개.

[![22 Proxmox 가상화 화면](screenshots/22-virtualization.png)](screenshots/22-virtualization.png)

### 23 Proxmox 호스트별 게스트

노드 선택으로 QEMU VM·LXC 범위와 런타임 자원 상태를 조회.

[![23 Proxmox 호스트별 게스트 화면](screenshots/23-proxmox-host-detail.png)](screenshots/23-proxmox-host-detail.png)

### 24 Proxmox 모바일

390px 화면에 표시된 시험 노드와 검색·필터.

[![24 Proxmox 모바일 화면](screenshots/24-proxmox-mobile.png)](screenshots/24-proxmox-mobile.png)
