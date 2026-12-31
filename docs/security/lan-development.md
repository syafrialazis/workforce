# LAN development over HTTPS

> **Development only.** Skip this guide when deploying to production. Production still requires HTTPS. The [production reverse proxy](authentication.md#deployment) presents its own trusted certificate. Keep the development certificate authority (CA), keys and device profiles out of production.

Use this Windows setup for short phone and tablet tests on a trusted local network. On a fresh machine, review the examples below and complete [certificate setup](#certificate-setup-and-renewal) before starting the server.

## Assumptions and example configuration

Replace the example paths, network and address with those of your test machine throughout this guide.

| Setting                | Example                                  | How to adapt it                                                                                                                                                                     |
| ---------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform               | Windows x64, PowerShell, Node.js 26      | Run the commands in PowerShell. Follow the [project setup](../../README.md#local-setup) first.                                                                                      |
| Project root           | `%USERPROFILE%\Documents\wfm`            | Open the folder containing this project's `package.json`. Your account and checkout path may differ.                                                                                |
| PC address             | `192.168.100.50` on `192.168.100.0/24`   | Run `ipconfig` and find the IPv4 address of the PC's active LAN adapter. Use the PC address, not the gateway, subnet address or phone address.                                      |
| HTTPS port             | `3000`                                   | Choose an available port. Change the port in `--port`, `NEXTAUTH_URL` and every device's login URL together.                                                                        |
| Local application data | `%LOCALAPPDATA%`                         | Run `$env:LOCALAPPDATA` in PowerShell to see your account's path. In File Explorer, enter `%LOCALAPPDATA%`.                                                                         |
| Certificate folder     | `%LOCALAPPDATA%\WFM\lan-https`           | This is a project-specific choice. Create a private folder outside the repository for a fresh setup. If you choose another location, update `$tls` and all certificate paths below. |
| Certificate utility    | Portable `mkcert` v1.4.4 for Windows x64 | This is the version used for setup. Verify the approved binary for your platform.                                                                                                   |

**Required** — Each test device must be able to reach the PC on the selected port. Use the same HTTPS origin on every device. The server certificate must cover the PC's IP address. Changing only the port does not require a new certificate. Changing to an IP outside the certificate's coverage requires a replacement.

**Recommended** — Use a static address or a router DHCP reservation to keep the PC's address stable. Check for guest Wi-Fi isolation if the devices share a network name but cannot connect.

### Certificate files

The example paths below are relative to `%LOCALAPPDATA%\WFM\lan-https`. Only the public `WFM-dev-root.cer` file is needed on a test device.

```text
WFM\lan-https\
├── mkcert.exe
├── server.pem
├── server-key.pem
├── WFM-dev-root.cer
└── ca\
    ├── rootCA.pem
    └── rootCA-key.pem
```

| File                | Purpose and handling                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `mkcert.exe`        | Local tool for issuing certificates. No device installation is needed.                                                     |
| `server.pem`        | Public server certificate presented by Next.js. Keep it with the server configuration.                                     |
| `server-key.pem`    | Private server key. Never share it.                                                                                        |
| `WFM-dev-root.cer`  | Public CA certificate in DER format. Transfer only to approved test devices and verify its fingerprint before trusting it. |
| `ca\rootCA.pem`     | The same public CA certificate in PEM format for local tooling.                                                            |
| `ca\rootCA-key.pem` | Private signing key. Anyone with this key can issue certificates trusted by devices that trust this CA. Never share it.    |

## Network access

**Exposure** — Binding to a LAN address lets other reachable clients attempt connections. It does not restrict access to the devices that trust the certificate. The current workstation has broad inbound Node.js permissions on the Public profile. Use test accounts and non-sensitive data, avoid guest or shared networks, never forward the port on a router and stop the server after testing. Keep Windows Firewall enabled. Review existing rules separately before narrowing them. A more specific allow rule alone does not remove broader permissions.

## Start a test session

Confirm you have a valid certificate for the selected address. For a fresh setup or renewal, complete [certificate setup](#certificate-setup-and-renewal) first. Stop the existing project server with Ctrl+C after saving your edits. Next.js uses one development lock per project. Open a **fresh PowerShell window** or a **terminal** in the project root and run the following commands.

```powershell
$ip = '192.168.100.50'
$tls = Join-Path $env:LOCALAPPDATA 'WFM\lan-https'
$env:NEXTAUTH_URL = "https://${ip}:3000"
npm.cmd run dev -- --hostname $ip --port 3000 --experimental-https `
  --experimental-https-key "$tls\server-key.pem" `
  --experimental-https-cert "$tls\server.pem" `
  --experimental-https-ca "$tls\ca\rootCA.pem"
```

```bash
ip='192.168.100.50'
tls="$HOME/.local/share/WFM/lan-https"

export NEXTAUTH_URL="https://${ip}:3000"

npm run dev -- --hostname "$ip" --port 3000 --experimental-https \
  --experimental-https-key "$tls/server-key.pem" \
  --experimental-https-cert "$tls/server.pem" \
  --experimental-https-ca "$tls/ca/rootCA.pem"
```

Keep all three certificate arguments. The [Next.js development CLI](https://nextjs.org/docs/app/api-reference/cli/next) can otherwise generate different certificates inside the project. Check that the console reports HTTPS and the exact port. Do not continue on a certificate warning or an HTTP fallback.

Open **https://192.168.100.50:3000/login**. Leave the console running. The override applies to that shell and its child processes. Leave `.env` unchanged. The origin must include the scheme and port with no trailing slash. Using localhost on a phone targets the phone itself. Mixing addresses can break redirects, activation links and import requests. Use a fresh sign-in and avoid sending development activation links to real users.

## Trust on iPhone and iPad

1. Obtain IT approval for managed devices. Use the organization's certificate deployment process if required. Installing a trusted root gives it authority to authenticate other sites too.
2. Transfer **only** `%LOCALAPPDATA%\WFM\lan-https\WFM-dev-root.cer` using an authenticated channel. Never distribute the folder, `server-key.pem` or `ca\rootCA-key.pem`. Do not serve certificates from the application's public directory.
3. Verify the public certificate's SHA-256 fingerprint against the workstation before trusting it. In PowerShell run `Get-FileHash "$env:LOCALAPPDATA\WFM\lan-https\WFM-dev-root.cer" -Algorithm SHA256`. Compare with the certificate details on the receiving device or have IT verify it.
4. Open the certificate on the device and install the downloaded profile in Settings. For manual installation, go to **Settings → General → About → Certificate Trust Settings** and enable full trust for this specific root. See [Apple's trust instructions](https://support.apple.com/en-us/102390). Never bypass a managed-device restriction.
5. Open the HTTPS login URL in Safari on the same LAN. Check for a warning-free connection, sign in, refresh the dashboard and open a template preview with camera capture enabled. Test taking, retaking, cancelling, replacing and removing a photo. Check the configured size and allowed formats. HEIC display depends on the browser. Close the preview and sign out.

## Stop and return to localhost

Press Ctrl+C in the LAN server console and close that window to discard the environment override. In a new PowerShell window run `npm.cmd run dev -- --hostname localhost`. Open http://localhost:3000/login. The normal plain HTTP exception is limited to localhost and 127.0.0.1. A bare `next dev` can listen on all interfaces.

When device testing ends, remove the development trust profile under **Settings → General → VPN & Device Management** or contact IT. For Windows, use `certmgr.msc` under **Trusted Root Certification Authorities → Certificates** for the current user. Verify the exact thumbprint against the public certificate before removing this root. Stopping the server alone leaves trust installed. If the CA key is exposed, remove trust on every device and replace the CA and server certificate.

## Certificate setup and renewal

This step changes trust on the workstation. Use an approved copy of [mkcert](https://github.com/FiloSottile/mkcert) and a private directory outside the project accessible only to the current user and SYSTEM. The current setup uses the portable Windows x64 v1.4.4 binary verified against the [WinGet manifest](https://github.com/microsoft/winget-pkgs/blob/master/manifests/f/FiloSottile/mkcert/1.4.4/FiloSottile.mkcert.installer.yaml). No npm installation is required.

For a fresh workstation, place the verified executable at the path below first. Use a dedicated CA directory. These commands issue a server certificate for the IP, export the public root in DER format and request Windows trust for the current user. Verify the Windows prompt before accepting.

```powershell
$ErrorActionPreference = 'Stop'
$ip = '192.168.100.50'
$tls = Join-Path $env:LOCALAPPDATA 'WFM\lan-https'
$env:CAROOT = Join-Path $tls 'ca'
foreach ($name in 'ca','server.pem','server-key.pem','WFM-dev-root.cer') {
  if (Test-Path (Join-Path $tls $name)) { throw "Existing certificate material found. Review before continuing." }
}
& "$tls\mkcert.exe" -cert-file "$tls\server.pem" -key-file "$tls\server-key.pem" $ip
if ($LASTEXITCODE) { throw 'Certificate creation failed.' }
$root = [Security.Cryptography.X509Certificates.X509Certificate2]::new("$env:CAROOT\rootCA.pem")
[IO.File]::WriteAllBytes("$tls\WFM-dev-root.cer", $root.RawData)
Import-Certificate -FilePath "$tls\WFM-dev-root.cer" -CertStoreLocation Cert:\CurrentUser\Root
```

```bash
#!/usr/bin/env bash

set -euo pipefail

ip='192.168.100.50'
tls="$HOME/.local/share/WFM/lan-https"

export CAROOT="$tls/ca"

mkdir -p "$tls"

for name in ca server.pem server-key.pem WFM-dev-root.cer; do
  if [[ -e "$tls/$name" || -L "$tls/$name" ]]; then
    echo "Existing certificate material found. Review before continuing." >&2
    exit 1
  fi
done

mkcert \
  -cert-file "$tls/server.pem" \
  -key-file "$tls/server-key.pem" \
  "$ip"

openssl x509 \
  -in "$CAROOT/rootCA.pem" \
  -outform DER \
  -out "$tls/WFM-dev-root.cer"

mkcert -install

echo "Certificate creation and installation completed."
echo "Certificate directory: $tls"

```

Close the setup shell to clear `CAROOT`. Check the server certificate expiry and IP with `certutil.exe -dump "$env:LOCALAPPDATA\WFM\lan-https\server.pem"`. Before expiration or after an IP change, issue a replacement using the same private CA directory and **new** certificate and key filenames. Update the startup arguments together and verify the replacement before retiring the old pair. A new CA requires fresh trust on each device.

## Troubleshooting

| Symptom                           | Check                                                                                                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Timeout on mobile                 | Verify the PC's IPv4 address, listener, Wi-Fi client isolation, VPN routing and effective firewall rules. A working PC test alone cannot prove mobile reachability. |
| Certificate warning               | Check the device clock, IP address, certificate expiry and trust profile. Confirm the server presents the certificate signed by this root.                          |
| Redirect to localhost or HTTP 403 | Restart in a fresh shell with the matching HTTPS origin. Check `/api/auth/providers` for the expected callback origin. Preserve origin checks.                      |
| Page loads but controls fail      | Check the dev console for blocked resources and confirm the explicit hostname. Avoid wildcard development origins.                                                  |

## Production deployment

| Setting        | LAN development example                                | Production example                                                                                                             |
| -------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `NEXTAUTH_URL` | `https://192.168.100.50:3000`                          | `https://wfm.company.com` is illustrative. Substitute the actual external HTTPS origin without a trailing slash.               |
| HTTPS endpoint | Next.js development server with `--experimental-https` | Trusted reverse proxy with a certificate for the production hostname                                                           |
| Device trust   | Manually installed development root                    | A publicly trusted certificate normally needs no device setup. For an internal CA, ask IT how devices receive corporate trust. |
| Runtime        | `npm.cmd run dev`                                      | Production build and runtime behind the proxy                                                                                  |

Exclude the portable utility, development CA, keys, profiles and shell overrides from deployment packages and machine images. Configure production secrets, database access and firewall rules independently. Preserve the validated public host and scheme at the proxy and restrict direct access to the internal Node.js port. See [authentication deployment](authentication.md#deployment).
