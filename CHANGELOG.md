# Changelog

版本号遵循语义化版本。

## 0.0.1 — 2026-12-01

首个版本。

### 新增

- **装好即监控所在服务器**：插件在 Host 进程内每 60 秒采集一次，首次启动自动在
  `$DSH_HOME/dsh-server-monitor/` 建目录并写入默认阈值，不需要任何手工配置。
- **五类指标**：CPU（util/user/system/iowait/steal）、负载、PSI 压力、内存与 Swap、
  逐挂载点磁盘容量与 inode、逐设备磁盘 IO（IOPS/吞吐/await/util）、
  逐网卡收发与错误丢包、TCP 重传率、NVIDIA GPU（利用率/显存/温度/功耗）。
- **自动归因**：超阈值时定位到 `container:` / `service:` / `proc:` 三类 unit，
  走 cgroup v2。主因占比不足 40% 时报告「多源」而不硬指一个背锅的。
- **阈值告警**：连续 5 次超阈值才触发（约 5 分钟），回滞带 5%，冷却 120 分钟，
  可配每日上限。默认不发恢复通知。
- **事件快照**：每次告警存一份完整现场（指标 + TopN 归因 + 容器列表），
  路径 `incidents/YYYY/MM/DD/INC-*.json`。
- **DSH-IM 推送**：通过 `ctx.dshIm.send()` 在 Host 进程内投递，不经过 HTTP 鉴权。
  未安装 DSH-IM 时跳过推送，采集与记录照常。
- **侧边栏看板**：指标卡片、资源占用 TOP、告警记录、阈值编辑、推送目标选择。
- **Agent 工具**：`server_status` 查当前指标与归因，`server_incidents` 查历史事件。
- **保留策略**：metrics 14 天、incidents 90 天、`events.log` 10 MB × 5 轮转。

### 设计取舍

- **只用 Node 内置模块**，不引入任何第三方依赖，也不依赖 Python 或 systemd。
- **三处刻意避开的坑**：`ps` 的 `%CPU` 是生命周期均值不能用于归因，改为差分
  `/proc/[pid]/stat`；进程 RSS 会重复计算共享内存，容器改用 cgroup
  `memory.current - inactive_file`、进程用 PSS；cgroup `memory.current` 含 page cache，
  必须减掉 `inactive_file`。
- **TCP 重传率用 15 个采样的滑动窗口**，分母不足 1000 段时不判定。单次采样里
  「20 个包重传 19 个」会读出 95%，而真实日重传率可能只有 0.09%。
- **GPU 利用率阈值默认 95/100**：推理服务常驻 99% 是健康负载，不是故障。

### 已知限制

- 采集只在 DSH Host 运行时进行，Host 停止则停止。
- 进程级内存精确归因（PSS）需要 root；容器走 cgroup，不受影响。
- 仅支持 Linux，macOS 上只上报内存与负载。
