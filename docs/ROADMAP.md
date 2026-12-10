# Roadmap

Direction, not a promise: no dates, and priorities may change. The [issue tracker](https://github.com/userfypp/plan-measure/issues) is the source of truth; labels `priority: P0`–`P3` set the order (see [CONTRIBUTING.md](../CONTRIBUTING.md#labels)).

## Live slices

- [Open bugs](https://github.com/userfypp/plan-measure/issues?q=is%3Aissue+is%3Aopen+label%3Abug)
- [Good first issues](https://github.com/userfypp/plan-measure/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
- [Help wanted](https://github.com/userfypp/plan-measure/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22)
- [Test coverage tracker (#487)](https://github.com/userfypp/plan-measure/issues/487)

## Next (P2)

| Issue                                                       | Work                                               | Notes                                                  |
| ----------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------ |
| [#503](https://github.com/userfypp/plan-measure/issues/503) | Snap and constrain to Ortho when dragging vertices |                                                        |
| [#504](https://github.com/userfypp/plan-measure/issues/504) | Pan and pinch-zoom on touch and Safari trackpads   |                                                        |
| [#251](https://github.com/userfypp/plan-measure/issues/251) | Pages exceeds pause and memory budgets             | Investigate root cause                                 |
| [#235](https://github.com/userfypp/plan-measure/issues/235) | Text, callout and arrow markups                    | Schema migration                                       |
| [#236](https://github.com/userfypp/plan-measure/issues/236) | Highlight and stamp markups                        | After #235                                             |
| [#594](https://github.com/userfypp/plan-measure/issues/594) | Polygon cutouts (subtract area)                    | Schema migration                                       |
| [#595](https://github.com/userfypp/plan-measure/issues/595) | Waste percentage and slope factor in Takeoff       | Schema migration                                       |
| [#596](https://github.com/userfypp/plan-measure/issues/596) | Snap to vector PDF geometry                        | Web Worker, lazy                                       |
| [#597](https://github.com/userfypp/plan-measure/issues/597) | Open and save `.planmeasure` directly on disk      | File System Access API + PWA File Handling             |
| [#234](https://github.com/userfypp/plan-measure/issues/234) | Small-screen and touch layout                      | Layout only; touch drawing later; phone layout in part |

## Later (P3)

| Issue                                                       | Work                                                        |
| ----------------------------------------------------------- | ----------------------------------------------------------- |
| [#507](https://github.com/userfypp/plan-measure/issues/507) | Keep high zoom sharp on large plans (tiled/windowed render) |
| [#231](https://github.com/userfypp/plan-measure/issues/231) | UI translations (i18n), Spanish first                       |
| [#216](https://github.com/userfypp/plan-measure/issues/216) | Visual walkthrough page (GitHub Pages)                      |
| [#598](https://github.com/userfypp/plan-measure/issues/598) | Native desktop build (Tauri v2)                             |
| [#599](https://github.com/userfypp/plan-measure/issues/599) | Split legacy schema migrations out of `persistenceCodec.ts` |
| [#497](https://github.com/userfypp/plan-measure/issues/497) | Warn when Compare pages differ in size                      |
| [#508](https://github.com/userfypp/plan-measure/issues/508) | Import a `.planmeasure` file by dropping it                 |
| [#509](https://github.com/userfypp/plan-measure/issues/509) | Offer a reload when a new version is ready                  |
| [#510](https://github.com/userfypp/plan-measure/issues/510) | Warn about conflicting tabs before editing                  |
| [#515](https://github.com/userfypp/plan-measure/issues/515) | CSV export errors name the invalid measurement              |
| [#524](https://github.com/userfypp/plan-measure/issues/524) | Hover-style background on the focused page in Pages         |

## Principles

- Plans stay in the browser: no uploads, no accounts.
- Performance budgets and golden tests are contracts; see [PERFORMANCE.md](PERFORMANCE.md).
- Project files stay backward compatible; schema changes ship with a migration.

## Get involved

Pick an issue labeled [`good first issue`](https://github.com/userfypp/plan-measure/labels/good%20first%20issue) or [`help wanted`](https://github.com/userfypp/plan-measure/labels/help%20wanted) and comment before starting. Read [CONTRIBUTING.md](../CONTRIBUTING.md) and [ARCHITECTURE.md](ARCHITECTURE.md). Propose ideas in [Discussions](https://github.com/userfypp/plan-measure/discussions) or open an issue. Contributors can be listed in [CREDITS.md](../CREDITS.md).
