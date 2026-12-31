# HTTPS gateway

Publish one dedicated HTTPS hostname at the site root inside the VPN. Use a certificate trusted by client devices. Match the external origin, including any nonstandard port, to NEXTAUTH_URL. Reject unrecognized hosts before forwarding. Keep the Node listener on loopback. If the corporate gateway is remote, route it over verified TLS to a restricted local front end beside Node. Restrict that hop to the gateway.

## Common policy

- Preserve paths, query strings, methods, cookies, Origin and response headers including separate Set-Cookie fields. Replace client forwarding headers at the trusted edge. Send the validated public Host and X-Forwarded-Host and set X-Forwarded-Proto to https. Use a trusted hop list when chaining proxies.
- Permit the application's GET, HEAD, POST, PUT and DELETE traffic. Set bounded body limits that allow configured uploads, including evidence up to 10 MiB. Test workbook limits independently. Allow at least 90 seconds initially for [completed reports](../features/completed-work-order-pdf.md). Apply aggregate traffic limits appropriate to shared VPN addresses.
- Disable shared caching for authenticated pages, APIs and downloads. Preserve private and no-store directives, attachment headers and streaming. Restrict temporary buffering files. Omit bodies, query strings, cookies, tokens and authorization headers from logs. Check access and error log formats.
- Keep database, application directory, backups and evidence outside all static mappings. Verify browser security policies with sign-in, reports and maps before enforcing site-specific restrictions.

## Nginx

Inside the approved TLS virtual host for workforce.example.org on 443, use this [proxy location](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) as a starting point. Configure certificate, VPN restriction, default host rejection, logging and request budgets separately. Validate with `nginx -t` before an approved reload.

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host workforce.example.org;
    proxy_set_header X-Forwarded-Host workforce.example.org;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Forwarded "";
    proxy_cache off;
    proxy_buffering off;
    proxy_read_timeout 90s;
    client_max_body_size 10m;
}
```

## Apache HTTP Server

Enable proxy, proxy_http, headers and TLS support in the site's approved configuration. In the dedicated HTTPS virtual host with Host validation, adapt the [reverse proxy mapping](https://httpd.apache.org/docs/2.4/howto/reverse_proxy.html). Check syntax with `apachectl configtest` where available.

```apache
ProxyRequests Off
ProxyPreserveHost On
ProxyAddHeaders Off
RequestHeader unset Forwarded
RequestHeader unset X-Forwarded-For
RequestHeader set X-Forwarded-Host "workforce.example.org"
RequestHeader set X-Forwarded-Proto "https"
ProxyPass "/" "http://127.0.0.1:3000/" timeout=90
ProxyPassReverse "/" "http://127.0.0.1:3000/"
```

## IIS

Confirm [URL Rewrite and Application Request Routing](https://learn.microsoft.com/en-us/iis/extensions/url-rewrite-module/reverse-proxy-with-url-rewrite-v2-and-application-request-routing) are approved and available. Review server-wide ARR effects with the IIS owner before enabling proxying. Bind the dedicated site to the HTTPS hostname. At the site root rewrite `^(.*)$` internally to `http://127.0.0.1:3000/{R:1}`, preserve the query and stop further rules. Configure host preservation and authorized forwarding variables with the IIS administrator. Check request filtering, WebDAV method handling, response caching and ARR timeouts for this site. Test PUT and DELETE with disposable evidence before sign-off.

## Existing corporate gateway

Give the gateway owner the common policy, public origin and approved upstream. Confirm that authentication middleware preserves application cookies and that the gateway has no alternate public route. Record effective settings and observed results in the [checklist](../security/deployment-checklist.md).
