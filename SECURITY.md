# Security policy

Walzer runs user-supplied compositions, which are JavaScript. In the browser, each compile runs in a sandboxed iframe and worker with an opaque origin and a Content Security Policy that blocks network access (see [the editor docs](docs/EDITOR.md)). A way for a composition to escape that sandbox, reach the network, read the page or its storage, or run code in the page is a security bug.

The Node.js scripts (`npm run render`, `npm run examples`) run compositions **without** a sandbox by design; only use them with trusted source. Reports that rely on running untrusted code through those scripts are out of scope.

## Reporting a vulnerability

Please do not open a public issue. Report it privately through GitHub's [private vulnerability reporting](https://github.com/DominikScholz/walzer/security/advisories/new). Include a composition or steps that reproduce it, and the browser and version you used.

You can expect an acknowledgement within a week. Fixes are released on `main`; there are no maintained release branches yet.
