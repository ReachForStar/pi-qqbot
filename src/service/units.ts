export interface UnitContext { nodePath: string; cwd: string; entry: string; stateDir: string; configPath: string }  // 服务定义生成：只负责渲染文本，写盘与启用由 CLI 做。
export function systemdUnit(context: UnitContext): string {
	return `[Unit]
Description=pi-qqbot（pi agent 的 QQ 机器人桥接）
After=network-online.target
Wants=network-online.target
[Service]
Type=simple
WorkingDirectory=${context.cwd}
Environment=PI_QQBOT_CONFIG=${context.configPath}
ExecStart=${context.nodePath} --import tsx ${context.entry}
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=20
StandardOutput=append:${context.stateDir}/service.log
StandardError=append:${context.stateDir}/service.log
[Install]
WantedBy=default.target
`;
}
export function launchdPlist(context: UnitContext): string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>Label</key>
\t<string>eu.pi-qqbot</string>
\t<key>ProgramArguments</key>
\t<array><string>${context.nodePath}</string><string>--import</string><string>tsx</string><string>${context.entry}</string></array>
\t<key>EnvironmentVariables</key>
\t<dict><key>PI_QQBOT_CONFIG</key><string>${context.configPath}</string></dict>
\t<key>WorkingDirectory</key>
\t<string>${context.cwd}</string>
\t<key>RunAtLoad</key><true/>
\t<key>KeepAlive</key>
\t<dict><key>SuccessfulExit</key><false/></dict>
\t<key>StandardOutPath</key><string>${context.stateDir}/service.log</string>
\t<key>StandardErrorPath</key><string>${context.stateDir}/service.log</string>
</dict>
</plist>
`;
}
