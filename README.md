# IN-NetDeck

IN-NetDeck은 시험함의 설비·네트워크를 관제하고, 서버 연결 진단과 시험 개통 업무를 수행하는 개발판입니다. 저장소 이름은 **KNMS**입니다. 시험 인벤토리 339대 중 물리서버 5대를 42U 랙 2개에 3대와 2대로 배치했습니다. 관제·관리 12개, 개통 4개, 운용 점검·가상화 각 1개 화면을 제공합니다.

**현재 배포 범위는 LAB입니다.** 인벤토리·가입자·지표는 합성 데이터입니다. HTTP, Redfish HTTPS, SNMPv3 authPriv, Host Agent HTTPS 및 개통 시험 Core는 로컬 시험 서비스와 실제 소켓으로 통신합니다. 운영 실장비 적합성 및 반입 승인은 별도 검증이 필요합니다.

- [개발 진척표와 검증](docs/PROGRESS.md)에서 마스터 G0–G5, M01–M44, S2 P01–P15의 구현·시험·현장 의존성을 확인합니다.
- [LAB 운영서](docs/LAB-OPERATIONS.md)에서 일일 상태 점검, 작업 대조와 재기동, 증상별 조치·예방정비를 확인합니다.
- [화면과 사용법](#화면)에서 18개 메뉴를 확인하고, [화면 갤러리](docs/SCREENSHOTS.md)에서 전체 캡처를 크게 볼 수 있습니다.

## 현재 개발 진척

2026-12-08 기준입니다. **LAB 검증**은 현재 환경에서 실행하고 확인한 범위입니다. **부분 구현**은 LAB에서 확인할 수 있는 기능과 추가 개발·현장 연동이 필요한 조건이 함께 있는 상태입니다.

| 상태 | 항목 | 확인한 결과 | 남은 작업 |
| --- | --- | --- | --- |
| LAB 검증 | 관제 웹 화면 | 관제·관리 12개, 개통 4개, 운용 점검·가상화 각 1개를 제공. 시험 자산 339대와 랙 2개를 표시 | 승인된 설치 자산, 배선·실장표, 거점 권한 반영 |
| LAB 검증 | 서버 수집·연결 설정 | 프로토콜 9종 설정·JSON 저장. HTTP/JSON, Redfish, SNMPv3 authPriv, Host Agent HTTPS 4종에서 수동 시험과 자동 수집 확인 | 장비별 승인 API·MIB, 운영 인증과 데이터 매핑 |
| LAB 검증 | Proxmox 조회 | 검증된 HTTPS GET으로 노드 5대, QEMU VM 15개·LXC 5개를 조회. 390px 보기, 게스트 필터·수집 오류 확인 | 실클러스터 API 토큰·CA·ACL, 전체 대상과 실제 부하 확인 |
| LAB 검증 | 운용 점검·SQLite | DB·수집·개통 상태, 가동시간 확인. 실행 중 WAL DB 백업·복원 및 기존 파일 덮어쓰기 거부 시험 통과 | 자동 백업과 보존·복구 목표, 장애 훈련 |
| LAB 검증 | 자동 시험 | 관제 수집 4건, 개통 6건, Proxmox 2건, SQLite 복원 1건으로 총 13건 통과 | 운영 부하·현장 인수 시험 별도 수행 |
| 부분 구현 | 관제 요구 M01–M44 | 28개 항목에 LAB 기능이 있으며 16개는 미구현. 설비·트래픽·랙·서버 순위·장애 이력·합성 가용률 조회 | 알람 인지/임계치·장비/도메인 편집·실제 KPI·장기 데이터 보존 |
| 부분 구현 | 개통 요구 P01–P15 | 15개 항목의 LAB 범위를 구현. CSV 검증·승인, SIM 시험 제작, 자원 예약, 개통·변경·해지, 미확정 조회 대조 확인 | 실제 가입자 Core·제조사 XLSX와 키관리 계약, 권한 분리·실운영 승인 |
| 부분 구현 | 호스트 Agent·품질 측정 | 합성 Host Agent의 HTTPS 푸시와 수신·표본 검증 | 실제 Rocky Agent 설치·갱신·철회, 프로세스·NIC, 측정 Probe, 단절 재전송 |
| 미검증·미구현 | 운영 보안 | 미리보기 접근 통제와 LAB 설정 검증을 사용 | 제품 로그인·RBAC·MFA·감사 정책과 K-RMF 시험·승인 |
| 미검증·미구현 | 현장 도입·이중화 | 실장비 인수 시험 0건. 마스터 G0–G5 완전 통과 0/6, 운영 반입 조건 충족 0/8 | 실제 장비·망·권한, 현장 성능·24시간 운전, 장애 복구·이중화 인수 |

[개발 진척표](docs/PROGRESS.md)에서 요구사항별 출처, 구현, 시험 및 통과 기준을 확인할 수 있습니다.

## 화면

| 메뉴 | URL 해시 | 조회 내용과 사용 방법 |
| --- | --- | --- |
| 통합현황 | `#overview` | 수집 상태와 마지막 갱신, 자산·장애·주의 수, 시험함 2랙, 트래픽과 최근 경보를 한 번에 확인합니다. 카드와 바로가기로 상세 화면에 진입합니다. |
| 네트워크 토폴로지 | `#topology` | 5G 접속, L3, 두 랙, 전원, IoT, 음성 중계 그룹의 시험 연결을 봅니다. 그룹 선택 시 상태별 수와 장애·주의 우선 자산이 표시됩니다. 평면/입체 전환과 확대·축소를 지원합니다. |
| 설비 현황 | `#facilities` | 장비 유형과 상태별 수량을 비교합니다. DU/RU·Core 등 확인되지 않은 실장비 수량과 공급사 수집 규격은 확인 항목으로 표시합니다. |
| 랙 실장도 | `#racks` | 랙별 U 위치, 서버 3대와 2대, 점유량과 장비 상태를 확인합니다. 전면·입체를 전환하고 장비를 선택하면 최근 CPU 또는 수집 상태가 표시됩니다. |
| 자산 인벤토리 | `#assets` | 시험 자산 339대의 ID·유형·상태를 검색하고 랙 위치와 가능한 서버 자원값을 확인합니다. |
| 트래픽 발생 | `#traffic` | 합성 주간 전송량과 서비스·PDCP·AIR의 시간별 추이를 비교합니다. 시간 구간을 바꿔 보기 범위를 조정합니다. |
| 호 설정 품질 | `#quality` | RRC·NR HO·DRB·PDU 세션별 시도수와 성공률을 비교합니다. 마스터·시안의 정의 미확정 지표는 하단의 공급사 확인 항목에 남깁니다. |
| 트래픽 처리 | `#processing` | GTP·PDCP·Ethernet 트래픽과 등록·인증·QoS Flow 처리 성공률을 비교합니다. 데이터는 합성 표본입니다. |
| 장애 발생 | `#alarms` | 활성 장애·주의·해제 이력 수, 최근 발생과 해제 시각, 설비 유형별 이벤트를 확인합니다. |
| 설비 가용률 | `#availability` | 합성 30일 관측 구간을 기준으로 가용률·관측률·MTBF·MTTR 및 유형별 상태를 함께 확인합니다. |
| 서버 자원 | `#resources` | CPU·메모리·디스크·네트워크 I/O별 상위 5대를 비교합니다. 지표를 수집하지 못한 서버는 해당 순위에서 제외합니다. |
| 관리자 설정 | `#admin` | 응용서버별 JSON 연결 프로필을 편집·저장·내보내고, 수동 연결 시험과 마지막 자동 수집을 따로 확인합니다. **지표 출처·연동 분석**에서 KPI별 프로토콜·Agent·공급사 확인사항을 봅니다. |
| 개통 대시보드 | `#provisioning` | 시험 개통의 자원 보유·가용·점유와 작업 상태 요약을 확인하고 자원, 요청, 현황으로 이동합니다. |
| 통신 자원 | `#provisioning-resources` | **자원 관리**의 단말·SIM·번호·IP·모델·SIM 제작 탭에서 목록과 대역 점유를 확인합니다. CSV 등록·검토와 시험 제작 Input 파일을 처리합니다. |
| 개통·변경·해지 | `#provisioning-requests` | **요청 관리**의 개통·변경·해지 탭에서 요청을 등록하고 검토 결과를 저장한 뒤 승인 작업을 실행합니다. 응답 유실 등 결과 미확정은 기존 요청에서 상태를 대조합니다. |
| 개통 작업 현황 | `#provisioning-status` | **개통 현황**의 가입 현황과 작업 이력 탭에서 자원 할당·결과·이력을 비교하고 시험 CSV를 내보냅니다. |
| 운용 점검 | `#operations` | 앱과 SQLite 준비 상태, 최신 수집과 개통 작업 상태를 확인합니다. 재기동·장애 기록·예방정비는 [LAB 운영서](docs/LAB-OPERATIONS.md)를 사용합니다. |
| Proxmox 가상화 | `#virtualization` | Proxmox 5개 시험 노드와 API에 보이는 QEMU VM·LXC를 조회합니다. 호스트 카드에서 게스트를 좁히고 유형·상태·검색어로 필터링합니다. CPU·메모리·할당 디스크와 API가 반환한 네트워크 카운터를 확인합니다. |

자원 순위는 지표마다 독립 계산합니다. 시험 호 설정 성공률은 `sum(success) / sum(attempt)`를 사용합니다. 가용률은 정상과 장애로 관측된 구간에서, 관측률은 정비 제외 구간에서 따로 계산합니다. 가용성 화면의 30일 표본은 합성 시나리오입니다. 실제 가용성, SLA, MTTF를 산정하려면 추적 가능한 기간별 운영 기록이 필요합니다.

ERAB, SR(POD), REGI(DU), Mir MAC 등은 시안의 명칭을 유지하고 공급사 정의·계층·분모를 확인할 때까지 매핑 대기로 표시합니다. 세부 출처와 에이전트 설치 조건은 **관리자 설정 → 지표 출처·연동 분석**에 있습니다.

### 화면 캡처

각 화면의 상단 **화면 캡처**에서 현재 화면의 캡처 모드를 엽니다. 직접 열려면 `/?capture=1#racks`처럼 `capture=1` 뒤에 화면 해시를 붙입니다. 캡처 모드에 시험 데이터와 화면이 설명됩니다. 편집·실행 동작을 제외한 화면을 공유하고, 작업은 일반 화면에서 수행합니다. 캡처 모드는 LAB 표시 선택이며 제품 인증·권한 기능이 별도로 필요합니다. 클라우드 미리보기에서는 `/downloads/in-netdeck-screenshots.zip`으로 캡처 모음을 받을 수 있습니다.

[전체 캡처 29장과 설명](docs/SCREENSHOTS.md)

| 통합현황 | 랙 실장도 · 입체 |
| --- | --- |
| [![통합현황](docs/screenshots/01-overview.png)](docs/screenshots/01-overview.png) | [![랙 실장도 입체 보기](docs/screenshots/13-racks-3d.png)](docs/screenshots/13-racks-3d.png) |
| **Proxmox 가상화** | **개통 대시보드** |
| [![Proxmox 가상화](docs/screenshots/22-virtualization.png)](docs/screenshots/22-virtualization.png) | [![개통 대시보드](docs/screenshots/17-provisioning-overview.png)](docs/screenshots/17-provisioning-overview.png) |

<details>
<summary>개별 PNG 목록</summary>

| 범위 | 캡처 |
| --- | --- |
| 관제·구성 | [01 통합현황](docs/screenshots/01-overview.png) · [02 토폴로지](docs/screenshots/02-topology.png) · [03 설비 현황](docs/screenshots/03-facilities.png) · [04 랙 전면](docs/screenshots/04-racks.png) · [05 자산 인벤토리](docs/screenshots/05-assets.png) · [13 랙 입체](docs/screenshots/13-racks-3d.png) · [25 Redfish 하드웨어 상세](docs/screenshots/25-rack-redfish-detail.png) |
| 성능·장애 | [06 트래픽 발생](docs/screenshots/06-traffic.png) · [07 호 설정 품질](docs/screenshots/07-quality.png) · [08 트래픽 처리](docs/screenshots/08-processing.png) · [09 장애 발생](docs/screenshots/09-alarms.png) · [10 설비 가용률](docs/screenshots/10-availability.png) · [11 서버 자원](docs/screenshots/11-resources.png) |
| 설정·운용 | [12 서버 연결 프로필](docs/screenshots/12-admin-profiles.png) · [14 지표 출처](docs/screenshots/14-admin-source-matrix.png) · [15 연결 성공](docs/screenshots/15-admin-test-success.png) · [16 연결 실패](docs/screenshots/16-admin-test-failure.png) · [21 운용 점검](docs/screenshots/21-operations.png) |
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

실행 후 `http://localhost:3000/`에 접속합니다. 앱 내 제품 로그인과 최초 관리자 설정은 미구현입니다. 위 로컬 명령은 웹 UI를 루프백에 바인딩합니다. 접근이 통제된 클라우드 미리보기에서는 웹 바인딩의 기본값 `0.0.0.0`을 사용합니다. 실행을 끝낼 때는 터미널에서 `Ctrl+C`를 누릅니다.

| 환경 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `NMS_BIND_HOST` | `0.0.0.0` | 웹 UI와 API의 바인딩 주소. 로컬 검증은 `127.0.0.1` 사용. |
| `PORT` | `3000` | 웹 UI와 조회·관리 API의 TCP 포트 |
| `EMULATOR_PORT` | `3001` | 루프백 HTTP 스냅샷과 시험 시나리오 |
| `REDFISH_PORT` | `3002` | 루프백 Redfish HTTPS TCP 포트 |
| `SNMP_PORT` | `3161` | 루프백 SNMPv3 UDP 포트, 1024–65535 |
| `HOST_AGENT_PORT` | `3445` | 루프백 Host Agent HTTPS 수신 TCP 포트 |
| `NMS_DATA_DIR` | 프로젝트 디렉터리의 `data/` | 스냅샷·장애·프로필·진단·시험 개통을 담은 `lab.sqlite` 디렉터리 |
| `NMS_PROXMOX_CONFIG` | 미지정 | 미지정이면 Proxmox LAB 사용. 승인된 클러스터를 조회하는 JSON 설정 파일. |

포트를 바꿀 때는 관리자 화면에서 시험 기본값을 다시 적용한 뒤 프로필을 저장합니다. 저장 프로필의 엔드포인트가 현재 시험 리스너와 일치해야 통신합니다. 별도 DB와 포트로 시험 변경을 격리할 수 있습니다.

~~~bash
NMS_BIND_HOST=127.0.0.1 NMS_DATA_DIR="$(mktemp -d)" PORT=3300 EMULATOR_PORT=3301 \
  REDFISH_PORT=3302 SNMP_PORT=3261 HOST_AGENT_PORT=3446 npm start
~~~

LAB 데이터를 이관할 때는 먼저 앱을 정지하고 `NMS_DATA_DIR` 전체를 보존합니다. 별도의 비어 있는 데이터 디렉터리에 복사한 뒤 테스트 포트로 실행하여 프로필과 장애 목록을 확인합니다. 운영용 백업 자동화, 무중단 백업 정책 및 장애 복원 시험은 [LAB 운영서](docs/LAB-OPERATIONS.md)와 운영 준비 항목에 정리했습니다.

### 클라우드 확인 사양과 권장 시작점

아래 클라우드와 초기 사양은 IN-NetDeck 관리 VM 기준입니다. 관리 대상인 Proxmox 물리 서버 5대의 사양은 별도 산정합니다. 루프백 단기 시험 한 번에서 대시보드 조회 240건 중 조건부 304가 228건이었으며 p95는 16.3ms였습니다. [시험 조건과 범위](docs/PROGRESS.md#검증과-운영-의존성)

| 구분 | 실측한 이번 클라우드 개발 VM |
| --- | --- |
| 가상화·OS | KVM x86_64, Debian GNU/Linux 13, Linux 6.18.64 |
| CPU | AMD EPYC 9V74, 논리 CPU 5개 표시, cgroup CPU 할당량 4 vCPU 상당 |
| 메모리 | cgroup 한도 16 GiB |
| 저장공간 | 작업공간 오버레이 32 GiB, 확인 시점 가용 약 30 GiB |
| 실행 도구 | Node.js 24.22.3, npm 11.19.1, SQLite 3.54.1, OpenSSL 3.5.7, net-snmp 3.29.3 |
| 검증 브라우저 | Chromium 156.0.8078.79 |

| 환경 | 초기 사양 | 검증 기준 |
| --- | --- | --- |
| 격리 LAB | 2 vCPU, RAM 4 GiB, 20 GiB | 합성 데이터와 작업 재현을 위한 초기 구성안입니다. |
| 고객 단일 노드 파일럿 | 4 vCPU, RAM 8 GiB, SSD 50 GiB | 초기 제안입니다. 현장 입력량과 보존 가정에 대해 24시간 연속 시험, SQLite/디스크 증가율과 응답 지연을 확인한 뒤 조정합니다. |
| Proxmox 물리 노드 5대 | 게스트 집계 후 결정 | 노드별 CPU·RAM 보장과 목표 오버커밋, 실제 VM/LXC 수·피크, HA 시 장애 노드의 대체 용량, 스토리지 IOPS·복제/백업, 네트워크를 따로 산정합니다. |
| 생산·이중화 | 현장 계측 후 결정 | 장비 수, 지표/초, 동시 작업, 보존·백업 공간과 장애영역을 수집합니다. Rocky Linux는 운영 후보이며 이번 검증은 Debian에서 수행했습니다. |

## 서버별 프로필 설정과 시험

1. `/#admin`의 **서버 연결 프로필**에서 서버를 고릅니다.
2. **연동 프로토콜**을 선택합니다. Redfish, SNMPv3, Host Agent는 **시험 기본값 적용**으로 현재 인스턴스의 주소·포트·경로·참조명을 채울 수 있습니다.
3. **수집 주기 (초)**, **타임아웃 (ms)**, 활성화 상태를 확인하고 **프로필 저장**을 누릅니다. 자격증명에는 아래 표의 참조명을 입력합니다.
4. **저장 프로필 연결 시험**을 누릅니다. 수동 시험은 연결 결과만 기록합니다. 다음 자동 수집에서는 같은 저장 프로필을 사용해 관제 표본을 갱신합니다.
5. **설정 JSON 보기**로 편집 값을 확인하고 **JSON 내보내기**로 전체 서버의 저장 설정을 내려받습니다. 프로필 단위의 동시 변경은 `revision`으로 검사합니다.

| 프로토콜 | LAB 기본 연결 정보 | 수집 범위 |
| --- | --- | --- |
| HTTP/JSON · `emulator-http` | `127.0.0.1:3001`, `/snapshot`, 참조명 비어 있음 | 시험 인벤토리·현재 상태·자원 표본과 시나리오 |
| Redfish/HTTPS · `redfish` | `127.0.0.1:3002`, `/redfish/v1/Systems`, `lab/redfish` | 읽기 전용 ComputerSystem 건강·전원 상태, 물리 메모리 용량·프로세서 수. OS 사용률은 미수집. |
| SNMPv3 authPriv · `snmp-v3` | `127.0.0.1:3161/udp`, 경로 비어 있음, `lab/snmpv3` | 시험 MIB GET, SHA-256 인증·AES 프라이버시, 상태·자원·속도. 문서용 PEN 32473 사용. |
| Host Agent/HTTPS · `agent-https` | `127.0.0.1:3445`, `/v1/telemetry`, `lab-host-agent-token` | 합성 송신기가 검증된 TLS·서버별 임시 Bearer로 푸시. 수신기가 서버 ID·표본 ID·지표 범위 검사. |

Redfish는 `/redfish/v1/Systems/SRV-01`처럼 선택한 서버에 맞는 멤버 경로도 지원합니다. REST/HTTPS, Syslog/TLS, SFTP, 가상화 API와 HTTPS 품질 Probe는 **설정만 저장**합니다. 시험 수집기는 서비스별 루프백 엔드포인트와 경로를 검사합니다.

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
| `GET /api/operations` · `GET /healthz` | 운용 상태 확인용 조회. 저장소와 자동 수집·개통 상태는 운영 화면에서 확인. |
| `GET /api/virtualization` | Proxmox 호스트·게스트, 출처, 최근 확인·오류 상태 |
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

구현은 Node.js 24, SQLite, 브라우저 JavaScript, CSS 3D·Canvas·SVG를 사용합니다. 런타임 의존성 `net-snmp`와 전이 의존성은 잠금파일에 고정돼 있습니다. 마스터 문서의 ASP.NET Core, PostgreSQL, 분리형 Collector·Agent 및 Rocky Linux 운영 구성은 제품화 때 검토합니다.

| 모듈 | 기능 |
| --- | --- |
| [server.mjs](server.mjs), [lab-collection.mjs](lab-collection.mjs) | 웹/API, 수집 주기, 표본 정규화, 상태·장애 반영 |
| [admin-api.mjs](admin-api.mjs), [public/admin.js](public/admin.js) | JSON 연결 설정, 버전 충돌 검사, 진단 결과, 출처 분석 |
| [provisioning-resources.mjs](provisioning-resources.mjs), [provisioning-jobs.mjs](provisioning-jobs.mjs), [provisioning-core.mjs](provisioning-core.mjs) | 시험 통신 자원·CSV·승인, 작업 상태와 예약, 로컬 Core |
| [proxmox.mjs](proxmox.mjs), [public/virtualization.js](public/virtualization.js) | 승인된 단일 클러스터의 자원 GET과 노드·게스트 화면 |
| [public/operations.js](public/operations.js), [scripts/lab-backup.mjs](scripts/lab-backup.mjs) | 운용 조회, LAB SQLite 백업·복원 점검 |
| [emulator.mjs](emulator.mjs), [metric-fixtures.mjs](metric-fixtures.mjs) | 합성 인벤토리·KPI·주간·가용성 시나리오 |
| [redfish-lab.mjs](redfish-lab.mjs), [snmp-lab.mjs](snmp-lab.mjs), [host-agent-lab.mjs](host-agent-lab.mjs) | 프로토콜 시험 서비스와 수집 로직 |
| [public/structure.js](public/structure.js), [public/metrics.js](public/metrics.js) | 토폴로지·랙과 설비·트래픽·가용성·자원 화면 |

첨부 **Smartship_NMS_Development_Prompt_v1.0.md** §3.2·3.3의 수집 후보·지원상태, §5.3의 계산 규칙, §6의 화면, §9의 시험, §12의 통과 조건, 부록 B·C의 KPI 및 공급사 확인사항을 참고했습니다. S1 통합관제는 마스터 문서의 추적목록을 참고했고, 첨부 S2 개통 운용자지침서는 실제 PDF p8–25의 업무 화면과 p26–31의 운영절차를 확인했습니다. S3 스크린샷은 정보 구성을 참고했습니다. 실제 실장·장비 수량·측정값은 인수자료가 필요합니다.

- Redfish는 DMTF 표준과 공급사 BMC 지원표를 확인합니다. [DMTF Redfish](https://www.dmtf.org/standards/redfish)
- SNMPv3는 USM 인증·프라이버시와 벤더 MIB 지원범위를 확인합니다. [RFC 3414](https://www.rfc-editor.org/rfc/rfc3414) · [RFC 7860](https://www.rfc-editor.org/rfc/rfc7860) · [RFC 3826](https://www.rfc-editor.org/rfc/rfc3826)
- 5G KPI는 관리 측정 정의와 공급사 EMS의 지표·필드·분모를 대조합니다. [3GPP TS 28.552](https://www.3gpp.org/dynareport/28552.htm)

## Proxmox 5개 물리 노드와 게스트 조회

기본 LAB 인스턴스의 **Proxmox 가상화**에서 시험 물리 노드 5대와 게스트 20개(QEMU VM 15개, LXC 5개)를 표시합니다. 실환경의 범위는 등록한 Proxmox 클러스터에서 조회 전용 API 토큰에 보이는 게스트입니다. 독립 클러스터나 단독 노드를 자동으로 찾는 기능은 별도의 등록 방식이 필요합니다.

실기기 연동을 시험하려면 클러스터 관리자에게 승인된 HTTPS 엔드포인트, 인증서 신뢰 정보, 노드·게스트 읽기 범위가 포함된 API 토큰과 분리된 토큰 비밀 파일을 받습니다. 클러스터 정책에 맞는 최소 조회 권한을 적용합니다. `PVEAuditor` 역할은 검토 가능한 읽기 권한 예시입니다. 토큰 특권 분리를 사용하면 사용자와 토큰 모두에 필요한 ACL이 적용돼야 합니다.

`NMS_PROXMOX_CONFIG`에 아래 JSON 파일의 경로를 지정해 앱을 기동합니다. 호스트·포트는 `endpoint`에만 입력합니다. 비밀 값은 JSON이나 스크린샷에 옮기지 않고 `tokenSecretFile`이 가리키는 보호된 파일을 사용합니다. 인증서가 운영체제 신뢰 저장소에 있으면 `caFile`을 생략합니다.

~~~json
{
  "endpoint": "https://pve-cluster.example.test:8006",
  "tokenId": "monitor@pve!inventory",
  "tokenSecretFile": "./pve-token.secret",
  "caFile": "./pve-ca.pem"
}
~~~

상대 파일 경로는 설정 파일의 디렉터리 기준입니다. 프로필 옵션의 **가상화 API / HTTPS**는 서버별 설정을 보존하는 항목이고, Proxmox 클러스터 조회는 위 별도 연결 파일을 사용합니다. 조회는 `GET /api2/json/cluster/resources?type=node`와 `?type=vm`으로 제한됩니다. 실환경 설정에 오류가 나면 해당 출처의 오류 또는 캐시된 지연 상태로 표시합니다.

호스트와 게스트의 CPU·메모리·디스크 값은 Proxmox가 보고한 자원입니다. 네트워크 I/O는 API가 제공한 누적 카운터입니다. 게스트 안의 프로세스, mount별 실제 사용량, 앱 상태는 승인된 게스트 Agent나 서비스 지표를 별도로 수집해야 합니다. 실제 모델·게스트 수·권한·CA·부하 적합성은 운영 환경에서 확인합니다. [Proxmox VE API](https://pve.proxmox.com/wiki/Proxmox_VE_API) · [Proxmox VE 사용자 관리](https://pve.proxmox.com/pve-docs/chapter-pveum.html)

## 시험 개통 흐름

1. **개통관리 → 통신 자원**에서 시험 단말·SIM과 가용 번호/IP 풀을 확인합니다. 모델을 만들거나 CSV 양식을 내려받아 시험 자원을 검증·등록한 뒤 승인 또는 반려합니다. 업로드 한도는 CSV 16 KiB, 100행입니다.
2. **개통·변경·해지**에서 개통·변경·해지의 대상을 선택하고 요청을 제출합니다. 요청·검토·실행이 각 단계에서 상태로 기록됩니다.
3. **개통 작업 현황**에서 가입 상태와 요청 이력을 확인합니다. Core 응답이 유실되면 작업이 결과 미확정으로 남습니다. **개통·변경·해지**로 이동해 기존 요청의 **결과 대조**를 누르면 시험 Core에 저장된 상태를 조회합니다. 해지 성공을 확인한 뒤 할당 자원을 회수합니다.
4. **운용 점검**에서 공용 DB와 수집·작업 상태를 확인합니다. 재기동 전에 진행 중 작업과 최신 상태를 기록하고, 재기동 후 같은 DB에서 다시 대조합니다. [LAB 운영서](docs/LAB-OPERATIONS.md)

개통 요청과 자원은 시험 Core 및 시험 도메인에 한정됩니다. 사용자가 보는 역할 구분과 운영 제품의 로그인·RBAC·승인자 권한 분리는 별도 검증이 필요합니다. 제조사 서버, 실가입자 식별자, 인증키, SIM 등록 비밀을 사용하기 전에 서비스별 현장 계약·권한과 보안 정책을 확보해야 합니다.

## 검증 범위

설치 후 `npm test`를 실행합니다. 프로토콜 시험은 별도 루프백 리스너를 열고, 통합 시험은 임시 SQLite에 프로필을 저장한 뒤 수동 연결 결과와 자동 수집이 일치하는지 확인합니다. 이번 클라우드 실행에서 자동 시험 13건이 모두 통과했습니다. 소요 시간은 약 21초입니다. 시험 구성과 현재 결과는 [개발 진척표](docs/PROGRESS.md#검증과-운영-의존성)에서 확인합니다.

| 검증 항목 | 환경·판정 | 검증 내용 |
| --- | --- | --- |
| 관제·개통·가상화 화면 | LAB · 브라우저 확인 | 자산 검색, 2랙·토폴로지, 차트 범위, 개통 CSV·제작·결과 대조, 가상화 필터·지연 상태와 390px 캡처 |
| 프로토콜 통신 | LAB · 자동 시험 | Redfish 인증서 검증·401·404·타임아웃, SNMPv3 authPriv MIB GET과 인증 거부, Host Agent HTTPS 푸시와 표본 확인 |
| 관리자 통합 경로 | LAB · 자동 시험 | 프로필 저장·재조회, 수동 시험과 자동 수집, 오류 후 복구, 외부 엔드포인트·다른 출처 요청 거부, 버전 충돌, JSON 내보내기 |
| 개통 자원·업무 | LAB · 자동 6건 통과 | CSV 검증·승인/반려, 중복 예약, Core 응답 유실·재시작 대조, 해지 회수 |
| Proxmox | LAB · 자동 2건 통과 | HTTPS 조회 전용 경로, 5개 노드와 게스트 20개, 인증서·토큰 오류, 수집 지연과 ID 보존 |
| SQLite 보존 | LAB · 자동 1건 통과 | WAL 상태 원본 복사, 복원 검증, 기존 파일 덮어쓰기 거부 |
| 현장 실장비 | 미실행 | 장비 모델·펌웨어·관리망·지원 명세·승인된 계정과 시험 장비 필요 |
| 운영 보안·성능·복구 | 미실행 | K-RMF 증빙·운영 계정과 세션, 실제 24시간 부하·복구·랙 장애와 운영 인수 검증 필요 |

## 운영 반입 전 남은 작업

다음 8개 항목을 운영 반입 판정 기준으로 둡니다. 실제 2랙 무중단 운영과 K-RMF 적합성은 별도의 현장 검증과 승인이 필요합니다.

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
