# PlotIt MCP 0.1.0 · alpha

PlotIt MCP is a separate macOS 14+ menu-bar application for using a local USB pen plotter from an MCP-compatible agent. The browser editor remains available independently. This alpha does not establish production hardware support.

The first public prerelease is `plotit-mcp-v0.1.0-alpha.1`, app version 0.1.0 build 5. Its universal package includes both Apple Silicon and Intel runtimes, is Developer ID signed and notarized, and includes its corresponding source and notices.

## Alpha 6 · Pen-height calibration · build 16

In **Set Up**, choose **Prepare Calibration Sheet** and review the preview. The sheet uses your saved pen-up and pen-down heights, with labeled samples at the four corners and a repeated sweep at the center. Interior rows are four percentage points apart. Agents can prepare the same sheet with `prepare_pen_height_sheet`, then use the regular preview and Start workflow. The paper list shows the dimensions of the 9 × 12 in (Arch A) preset.

The calibration job was exercised on a physical XyloDraw with EBB 3.1.7. An initial run stopped at 38% after a reported position shift. A fresh run with the origin recaptured completed. The cause of the shift is unconfirmed.

## Alpha 5 · Modern menu window · build 12

The toolbar popup now uses an app-owned transparent native panel, with matching 16-point glass and outer window masks, a native shadow, and popover material on macOS 14–25. It retains drawing previews and controls, follows the status item on its display, scrolls tall content, and dismisses on Escape or outside clicks. macOS 27 uses the native expanded-interface session for menu-bar tracking and keyboard navigation. Native setup/help windows retain update controls, text-editing shortcuts, unsaved-draft handling and dynamic sizing. A DEBUG-only isolated preview and whole-window light/dark captures exercise the actual outer surface without connecting hardware.

## Alpha 4 · build 11

`plotit-mcp-v0.1.0-alpha.4` removes the menu's extra rounded material layer so the native window owns its background and corner radius, without a second surface showing beneath it. The website now shows the current setup, connection menu, App settings and agent configuration screens, alongside the conversation progress card.

## Alpha 3 · build 10

`plotit-mcp-v0.1.0-alpha.3` simplifies the compact menu with one Connect / Disconnect toggle. A whole pen without lightning indicates disconnection; the lightning bolt appears when USB is connected, with a separate plotting variant. The menu removes repeated status lines and the agent-permission switch. Settings, help, updates and Quit remain available, with native Liquid Glass controls on macOS 26 and native bordered controls on earlier versions. The panel has rounded corners and a compact circular More menu. Clicking anywhere on Advanced calibration expands or collapses its settings. App settings provides one Automatic updates switch, enabled by default for checks and downloads; an explicit disabled choice persists. Manual update checks remain available. Existing saved agent-control Off preferences no longer gate agent use; settings, origin, fresh native presence and motion/update guards still apply.

## Alpha 2 · build 7

`plotit-mcp-v0.1.0-alpha.2` adds signed automatic updates from published GitHub releases using Sparkle 2.10.1. The app checks daily, downloads automatically and offers Install & Restart. Later keeps working and allows installation on a normal quit without reopening. About & Help contains update controls and preferences. Updates wait for drawings, pen changes, returning/stopping, preparation, calibration and unsaved setup; they never resume a drawing. Build 6 and earlier need this one manual upgrade before automatic updates are available.

## Included

- Native machine setup with paper presets, custom dimensions, pen calibration, machine orientation and accurate USB detection.
- Save & Continue, unsaved-change handling, a readiness checklist, copyable first prompt, and About/help.
- Agent setup tools for settings, USB connection, pen tests and explicit current-position origin capture.
- Interactive setup and live progress cards in compatible local MCP Apps clients; useful text and PNG results elsewhere.
- Agent control when the plotter is connected, saved settings and origin are ready, and a fresh native session is present. Disconnect releases the plotter; there is no separate permission switch.
- Drawing preview, estimated progress, elapsed and remaining time, Pause/Resume/Stop and physical pen-change instructions.
- Apple Silicon, Intel and universal packages with a bundled pinned Node runtime and native dependencies. No separate Node installation is required.
- Liquid Glass app icon on vivid magenta, with mask-resolved Regular-S LitSquare symbols and a separate menu-bar symbol while plotting.

## Install

Choose Apple Silicon for an M-series Mac or Universal for either Apple Silicon or Intel. Move PlotIt MCP.app to Applications, open it, and use Set Up. Configure your agent app, then start a new agent session. Ask it to check setup or open the setup card. Review a prepared drawing before requesting a physical plot.

The software is experimental. AxiDraw, NextDraw and other profile compatibility must be validated on the actual hardware. Simulation is not evidence of physical compatibility. There is no automatic job replay after interruption and no automatic drawing when readiness returns.

## Known limits

- macOS only; no Mac App Store distribution. Automatic updates begin with alpha 2 (build 7).
- Local stdio integration. A remote ChatGPT web bridge is not included.
- Interactive card rendering depends on client capabilities. Terminal-only clients retain tools and text/PNG feedback.
- Physically positioning the carriage, securing paper and loading a pen remain user tasks. Capturing origin does not home the machine.
- Progress is estimated from queued commands and remains below 100% until settled completion.
- The app and editor exchange SVG; they are separate workspaces.

For setup, recovery, updates and uninstalling, see [the Mac guide](../PLOTIT_MCP.md). Report issues at [GitHub](https://github.com/thierryc/Plot-It/issues) with app version/build, macOS version, CPU architecture, agent/client version and plotter profile. Review logs before sharing them.
