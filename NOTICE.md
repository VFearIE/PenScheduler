# License and third-party notices

## Project and inherited application code

PenScheduler-specific source is made available under GNU GPL version 3 or later (`GPL-3.0-or-later`). The complete GPLv3 text is in LICENSE. Inherited files such as `src/app.js` and `src/base-page.js` retain the original `Copyright (C) 2025 Langning Chen` and GPL-3.0-or-later notices.

Relevant upstream references:

- https://github.com/langningchen/miniapp
- https://github.com/penosext/miniapp/tree/4e6c29215091d6c523f998beb9dd6467587480fe

This repository does not relicense third-party packages. `aiot-vue-cli@1.0.32` and `falcon-ui@2.0.2` declare MIT in their npm metadata; Vue and other transitive packages retain their own licenses. Install them through the lockfile rather than copying `node_modules` into a release.

## Formal runtime dependency

The accepted 1.0.8 application uses the original AArch64/glibc `libjsapi_bridge.so`, included under `src/libs/arm64/` for the same build and packaging behavior as the existing release. MD5: `596874907697fdbd1c8faed0bb34222f`.

This binary's corresponding source and its separate license have not been recovered. Its inclusion does not make it project-authored GPL source. The older upstream `langningchen` native example is a different module and is not presented as corresponding source. Project application source, build inputs and formal client settings are provided; **the full dependency source chain remains incomplete**.

The independent `development/own-native-module` branch contains the new GPL native implementation and public-upload research. It is not part of the accepted main application and has not been deployed to the production service or substituted into the formal release.

## QuickJS compiler

Use QuickJS 2020-07-05 from https://bellard.org/quickjs/quickjs-2020-07-05.tar.xz . Download SHA-256: `63e9f77a4283cede6b37b75dbbe85cb57edc7dd646367650ac2901d9ef268a99`. QuickJS is distributed under its upstream MIT license by Fabrice Bellard and Charlie Gordon; retain its license if distributing its source or compiled tools. No compiler binary is included here.

The build preparation script records compatibility edits to the existing CLI workflow. These edits are specific to the tested project path and do not claim generic compatibility for all Vue 3 or browser build modes.

## X6P native frame scheduler

`native/fpsctl.c` and `src/libs/arm64/libjsapi_fpsctl.so` originate from 56dz, PR #1, commit a4cd9e6d5641bda1df0c34eb4530245574ad255f. The implementation declares GPL-3.0-or-later. Its QuickJS 2020-07-05 header retains the upstream MIT license under `native/vendor/QUICKJS-LICENSE`. This module is included in 1.0.9 and is separate from the independent native research branch.

## Silent mode: Magniswan / kill-speaker

Imported from https://github.com/Magniswan/kill-speaker at 098a09ab96c7fec717b6c13d3258aa9a8559e231 (version 0.1.2). The project owner reports having obtained the original author’s permission to integrate and continue this implementation. The upstream snapshot does not include a standalone LICENSE or a package license declaration; no license is inferred or reassigned to those upstream files. Original control sources and README are retained in `third_party/kill-speaker/`.

`native/speaker/route.c` preserves the upstream ALSA lock/save/restore and IPC approach, adding exact X7 Y02/P5 board and AW883xx amplifier control matching and backend-bound saved state. `native/speaker/jsapi.c` retains the upstream asynchronous process API, using the existing QuickJS header and the app-private control script. `view/speaker-control.sh` adapts the launcher to PenScheduler’s existing boot entry without installing the upstream firmware-test hook. PenScheduler UI and integration changes are maintained in this repository. Magniswan is credited second in the application.
