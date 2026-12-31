# Security policy

Send suspected vulnerabilities privately, including concerns about access to another worker’s orders or evidence. For ordinary installation problems, see [support](SUPPORT.md).

## Supported versions

The current evaluation release is `1.0.0-rc.1`. Security reports for this candidate and the current development code are welcome. Earlier development snapshots have no maintained security branch. No response deadline or backport is guaranteed.

## Report privately

1. If available, use **Security → Report a vulnerability** on [syafrialazis/workforce](https://github.com/syafrialazis/workforce/security). This option requires a public repository with [private reporting enabled](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately).
2. While the repository is private, contact the maintainer directly through the private channel used to arrange access. If you have no private contact and reporting is unavailable, use [Issues](https://github.com/syafrialazis/workforce/issues) only to request a confidential channel. Leave out the affected feature and all incident details.

## What to include

In the private report, include the version, operating system, database provider, affected role, expected behaviour, impact and minimal steps using synthetic data. Include only the configuration names relevant to the issue.

Never attach real employee records, evidence, credentials, cookies, environment files, database exports or raw logs. Test only on systems you are authorized to use. For a live incident, also contact your installation operator through your organization's incident process.

## Coordinated disclosure

Keep details out of issues, discussions and pull requests. Coordinate fixes and disclosure timing privately with the maintainer before publishing details.
