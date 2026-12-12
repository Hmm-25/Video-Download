# Security policy / Chính sách bảo mật

## Báo lỗ hổng / Reporting a vulnerability
Please **do not** open a public issue for a security problem. Use GitHub's private vulnerability reporting (the *Security* tab → *Report a vulnerability*) if it is enabled, or message the author privately on the [Discord server](https://discord.gg/Q4b7mEyHD8) (open a ticket and say it is a security report).

Xin **đừng** mở issue công khai cho lỗ hổng bảo mật. Hãy dùng chức năng báo cáo riêng của GitHub (tab *Security* → *Report a vulnerability*) nếu có bật, hoặc nhắn riêng cho tác giả trên Discord (mở ticket và ghi rõ đây là báo cáo bảo mật).

Include: extension version, browser and OS, what you can make the extension do, and steps to reproduce. Do not include real personal data.

## Phạm vi / Scope
In scope: the extension code in this repository (message handling between page and extension, URL validation, handling of downloaded data, permissions).
Out of scope: DRM bypass requests, issues in websites or browsers themselves, social-engineering.

## Ranh giới đã được rà soát / Boundaries reviewed
- The service worker only accepts messages from the extension itself and uses the sender's tab, not an id supplied in the message.
- The Telegram bridge forwards only `start`, `cancel`, `stop`, `report` (plus consent and language prompts) and sets the message type itself.
- Download URLs must pass `isSafeUrl` (no localhost, private or metadata addresses) and redirects into private networks are blocked on a best-effort basis.
- The terms-acceptance dialog is rendered in a closed shadow root so a page cannot click it.

These reviews were done by the author and by automated tests; they are not an independent audit. Known limits: DNS rebinding cannot be fully prevented from an extension; code running in the page's own JavaScript world can call what that world can already call.

## Phản hồi / Response
This is a small free project maintained by one person; there is no guaranteed response time. Reports are read and acknowledged as soon as possible.
