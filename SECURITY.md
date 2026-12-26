# Security Policy

## Supported Versions

SplitVault is currently an experimental Web3 payment platform
designed for development and testing on Base Sepolia.

Security fixes are prioritized for the latest version of the
main branch.

| Version | Security Support |
|---------|------------------|
| Latest `main` branch | Supported on a best-effort basis |
| Development branches | Not supported |
| Older commits and versions | Not supported |

SplitVault is not independently security-audited and should not
be used with real funds or production credentials.

For the current testnet release gates and known limitations, see
[PRODUCTION_READINESS.md](PRODUCTION_READINESS.md).

## Reporting a Vulnerability

We welcome responsible vulnerability disclosures from security
researchers, developers, and community members.

Please report security vulnerabilities privately through:

[Report a Vulnerability](https://github.com/akagyani/SplitVault/security/advisories/new)

Do not disclose vulnerabilities through public GitHub issues,
pull requests, social media, or public discussion channels.

### What to Include

- A description of the vulnerability.
- Affected components, files, and versions.
- Steps to reproduce the issue safely.
- Potential security impact.
- Suggested remediation, if available.
- Relevant logs or screenshots with sensitive data removed.

Never include private keys, seed phrases, access tokens,
production credentials, or personal user information.

## Scope

Security reports concerning the following components are welcome:

- Solidity smart contracts.
- Escrow and reversible transfer mechanisms.
- Recurring payment authorization.
- Wallet integration and authentication.
- Backend APIs and database access.
- Frontend security.
- Dependency and supply-chain vulnerabilities.
- Secret exposure and deployment configuration.

## Response Process

As a community-maintained project, we aim to:

| Activity | Target |
|----------|--------|
| Initial acknowledgment | Within 3 business days |
| Initial assessment | Within 7 business days |
| Progress updates | As significant developments occur |
| Remediation | Based on severity and complexity |

These timelines are best-effort targets rather than guaranteed
service-level commitments.

Confirmed vulnerabilities will be investigated, prioritized,
and addressed through coordinated disclosure where appropriate.
Reports that are not accepted will receive an explanation
when possible.

## Responsible Disclosure

We ask researchers to:

- Test only against authorized environments.
- Avoid accessing or modifying other users' data.
- Avoid disrupting services.
- Avoid using real funds during testing.
- Allow maintainers reasonable time to investigate and fix issues
  before public disclosure.

## Security Recognition

We appreciate responsible security research and may acknowledge
contributors in published security advisories with their consent.

SplitVault does not currently operate a paid bug bounty program.

## Disclaimer

SplitVault is a testnet research prototype. Use it at your own
risk. Independent security review is required before any
production or real-value deployment.

Thank you for helping make SplitVault safer.
