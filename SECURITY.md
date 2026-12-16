# Security Policy

## Supported versions

This repository is an educational project. Security fixes are applied to the
latest commit on `main`; older revisions are not maintained.

## Reporting a vulnerability

Please do **not** open a public issue for a security problem.

Use GitHub's private vulnerability reporting:

1. Open the repository's **Security** tab.
2. Choose **Advisories**.
3. Click **Report a vulnerability**.

Include:

- A description of the issue and its impact.
- Steps to reproduce, or a minimal proof of concept.
- The affected files or challenges.
- Any suggested remediation.

You can expect an acknowledgement within a few days. This is a volunteer-run
project, so please allow reasonable time for a fix and coordinated disclosure.

## Scope

This project runs locally inside a Docker container and does not operate a
production service. The most relevant classes of issues are:

- A challenge or reference solution that demonstrates unsafe code as if it were
  production-ready.
- A test or script that can delete or overwrite files outside the repository.
- A dependency with a known vulnerability.
- A secret or credential accidentally committed to the repository.

Vulnerabilities in the challenge code itself are still in scope: the repository
should teach safe patterns, even when a challenge deliberately contains a bug.

## Safe harbor

We will not pursue legal action against researchers who:

- Make a good-faith effort to avoid privacy violations, data destruction, and
  service disruption.
- Report the issue privately and give us a reasonable time to respond.
- Do not exploit the issue beyond what is necessary to demonstrate it.

Thank you for helping keep the project and its users safe.
