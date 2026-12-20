# 连接复用与有界长轮询交付

2026-12-20；仅本地源码与验证。未部署、重启、操作笔端或修改 Cloudflare/Caddy。

设备主程序保持静态 musl aarch64，独立 glibc 2.17 worker 内嵌于同一 assist-device ELF 的尾部，固定 PSATRN12 trailer。worker 用系统 libcurl.so.4 或 libcurl.so 的同一 easy handle 跨请求复用连接；没有把 keepalive 探活当成连接复用。运行时 worker 不可执行或依赖不全，会在发送请求前回退现有 curl 短轮询。在途失败不使用同序号重发，结果失败不重放命令。worker 关闭管道、PDEATHSIG、父程序 kill/wait 回收；不持有会话锁。

包仍为 a/assist-device 与 a/assist-ca.pem。无需 tools/package.py 或 prepareAssist 增加资源复制。私有目录 transport.new 是握手前临时可执行文件，握手后删除；transport.status 仅含 libcurl-reuse 或 curl-shortpoll。完整还原可将两者加入本应用私有清理名单，必须先等待原会话结束。

ADB 当前没有设备，未验证两支笔的 glibc loader/libcurl 实际安装状况。支持复用需要 /lib/ld-linux-aarch64.so.1、兼容 libcurl.so.4/.so 及其系统依赖；不能承诺所有目标启用复用。TLS 只由现有 libcurl/curl 实现，校验 CA/主机，TLS>=1.2，仅 HTTPS、不跟随重定向，清空继承环境，无 token argv/log。

服务端 poll 新增可选 wait=0..10，旧请求仍立即返回十行 PSA1。全局最多16个挂起等待，每会话最多一个；保留32请求线程上限与20秒在线阈值。Condition 等待释放全局锁，命令、配对、stop/renew、management-stop、GC 删除/递增序号会通知。每次醒来重查会话、令牌、所属seq和硬TTL；已接受seq不再重复认证。finally 释放槽位，断开客户端至多等本次10秒截止释放。

带wait响应增加 X-PenAssist-TTL: request，remaining取请求接受时剩余TTL，继续使用客户端 request_at+remaining-1 保守截止，不随长等待累计提前，也不延长硬TTL。X-PenAssist-Poll: wait 标明实际进入等待；fallback/旧服务立即空响应保持1秒节流。临近本地截止缩短wait，poll超时16秒/父看门狗17秒，其他7/8秒；本地取消20ms检查。

冻结文件：tools/assist_device.c、assist_transport.c、assist_transport_parent.h、assist_build.py、assist_latency_bench.py；server/assist.py、assist_management.py、assist_connection_test.py；build.sh 网络依赖检测段；.github/workflows/check.yml 增加 curl开发头及网络测试。其余现有未提交改动属于原候选/主线程。

构建：Zig 0.13、curl-dev（Alpine）或 libcurl4-openssl-dev（Ubuntu）。自动检测/usr/include与multiarch目录；只复制curl API头，不链接宿主libcurl。python3 tools/assist_build.py --out <new-stage>；显式 --no-reuse 可构建静态curl-only。默认缺头/Zig会构建失败，不静默交付无复用包。build.sh freshness已包含worker源码、parent头、builder与power profile。

/tmp/assist-final-check 已成功生成正式生产构建（非transport-test）。覆盖现有共享 .build/assist/assist-device 被 Minis 共享目录删除确认拦住后超时，未替换旧文件，未绕过确认重试。主线程可用 ASSIST_STAGE=/tmp/assist-final-check；原路径确认需由用户处理。

验证：
- python3 server/assist_connection_test.py：16项通过，27.073秒，日志 /tmp/assist-connection-tests.log。含16槽容量/其他控制可用、management-stop唤醒、superseded seq、过期释放、虚假唤醒、完整10秒TTL无漂移、旧服务节流、缺worker回退、断连释放、TLS拒绝未知CA、同TCP复用和主动关闭后重连、本地取消。
- python3 server/assist_test.py：16项通过，35.105秒，日志 /tmp/assist-existing-tests.log。
- PYTHONPATH=server python3 -m unittest discover -s server -p test_shell.py：17项通过，日志 /tmp/assist-shell-tests.log。
- assist_native_test.c/assist_power_test.c：严格 -Wall -Wextra -Werror 编译并通过。
- git diff --check 通过。

本地TLS基准（8次id/方案，20ms只读结果观测，电源transport-only mock，持久HTTP1.1前端适配器模拟公开代理，生产broker Connection:close不变）：

|方案|成功|POST/TCP|命令p50/p95 ms|排队p50/p95 ms|截止漂移秒|
|---|---|---|---|---|---|
|4cf4019基线|8/8|17/17|3077.9/3115.7|2012.2/2036.7|0|
|当前curl回退|8/8|17/17|387.1/411.9|167.8/204.0|0|
|当前复用+长poll|8/8|17/1|123.3/163.0|22.8/29.5|0|

完整基准 /tmp/assist-reuse-bench.json，错误输出为空。不是笔端/公网/Cloudflare对照，不能推断公网改善值。

服务端部署由主线程执行：备份线上 assist.py/assist_management.py，传送冻结两文件，使用线上Python进行py_compile，按现有unit名称重启broker，检查服务日志/无会话匿名poll应401+no-store；不要修改Caddy连接语义或增加线程。重启清空内存会话，主线程已确认无活动会话。回退同时恢复两文件并重启，旧客户端/新客户端均可用旧无wait服务。协商wait的设备仍使用相同API路径、表单、seq、PSA1十行、鉴权与输出上限；旧设备无wait的remaining语义完全保持。
