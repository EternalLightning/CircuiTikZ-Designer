/*
 * SPDX-License-Identifier: GPL-3.0-only
 * Part of CircuiTikZ-Designer; see LICENSE and NOTICE.md for copyright and origin.
 * Modified fork; license notice added 2026-10-30.
 */

/**
 * The main source file. Does only include {@link MainController}, which does the actual work.
 */

import { MainController } from "./internal"
import { initializeAgent } from "./controllers/agentController"

// @ts-ignore
window.mainController = MainController.instance
initializeAgent(MainController.instance)

// Stable release paths are populated by postbuild; Parcel must not hash these links.
// Development keeps working repository links until a production bundle is served.
if (process.env.NODE_ENV === "production") {
    document.querySelectorAll<HTMLAnchorElement>("a[data-legal-file]").forEach(link => {
        link.href = new URL(`./legal/${link.dataset.legalFile}`, document.baseURI).href
    })
}
