# RV Preview Studio — V1.0 Phase 01
Shared Tauri 2 + React + TypeScript project for Windows and macOS. Native builds must be tested on each OS.

## Start
Install Node.js (22 LTS recommended), Rust stable and Tauri OS prerequisites: https://v2.tauri.app/start/prerequisites/
Windows: Microsoft C++ Build Tools (Desktop development with C++) and WebView2. macOS: Xcode command line tools.
From the extracted project folder: `npm install`, then `npm run tauri dev`. Browser-only shell: `npm run dev`.

Phase 01 contains the approved-inspired UI, responsive demo, URL iframe prototype, presets, split view, rotation, fit-relative zoom and manual refresh. No native preview engine, folder launching, screenshot capture or verified connection detection yet. Hot reload depends on the loaded project's dev server. Websites with frame restrictions may not render; iframe previews do not emulate mobile browser APIs or user agent. Use trusted local projects only. No CSP bypass or remote Tauri capabilities are provided. The demo is an original placeholder, not PHUM-DHARMA source.

Build later with `npm run tauri build` on each target OS. Signing/notarization not configured. Dependencies use compatible version ranges; generate and commit lockfiles after first verified install. No native build verification performed in the packaging environment.
