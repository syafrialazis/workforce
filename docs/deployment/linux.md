# Linux installation

Use a maintained distribution compatible with Node 26 and the selected native modules. These example paths assume systemd and a local reverse proxy.

1. Create a dedicated unprivileged workforce account without interactive login. Install the release under `/opt/workforce/current`. Keep code owned by the installer. Allow the service to read and execute it and write only required runtime caches and private data.
2. Provision `/var/lib/workforce/evidence` and, for SQLite, `/var/lib/workforce/db` with service ownership and mode 0700. Keep configuration outside the release. Follow the [shared installation steps](README.md).
3. Adapt this [systemd service](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) example. Verify the Node path with `command -v node`. Use a root-only environment file with systemd-compatible quoting or the site's protected injection mechanism. Provide only runtime credentials. Check special characters against the build configuration.

```ini
[Unit]
Description=Workforce
After=network-online.target
Wants=network-online.target

[Service]
User=workforce
Group=workforce
WorkingDirectory=/opt/workforce/current
EnvironmentFile=/etc/workforce/runtime.env
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3000
Restart=on-failure
RestartSec=5
UMask=0077

[Install]
WantedBy=multi-user.target
```

After review, install as `/etc/systemd/system/workforce.service`. Run `systemctl daemon-reload`, then `systemctl enable --now workforce.service` with appropriate privileges. Check `systemctl is-active workforce.service`, startup logs and the loopback login page. Configure [Nginx, Apache or a corporate proxy](reverse-proxy.md) and complete [site acceptance](../security/deployment-checklist.md).
