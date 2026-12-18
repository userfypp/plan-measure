# Changelog

All notable changes to Plan Measure are documented in this file.

This changelog starts with v2.3.0. Earlier releases are documented in GitHub Releases.

## [2.17.1](https://github.com/planispan/planispan/compare/v2.17.0...v2.17.1) (2026-12-18)


### Fixed

* **deps:** patch transitive `semver` versions ([#734](https://github.com/planispan/planispan/issues/734)) ([0267286](https://github.com/planispan/planispan/commit/0267286df0b55c594a511876a41ad59668b3a379))
* preserve newer saved edits when a project opens slowly ([94f23be](https://github.com/planispan/planispan/commit/94f23be218d7eedef014a12de998b78bc5129cd7))
* **projects:** keep direct saves bound to the originating project ([#742](https://github.com/planispan/planispan/issues/742)) ([46c595d](https://github.com/planispan/planispan/commit/46c595dbf780fbb36de39e10c1b47d3a812cdb32))
* **pwa:** load guide posters on demand ([#735](https://github.com/planispan/planispan/issues/735)) ([67d8763](https://github.com/planispan/planispan/commit/67d876341ad7a13fbd08e20f32a4d5a78cb7187c)), closes [#718](https://github.com/planispan/planispan/issues/718)
* reject ellipse cutouts that surround the entire measurement ([94f23be](https://github.com/planispan/planispan/commit/94f23be218d7eedef014a12de998b78bc5129cd7))
* release replaced PDFs without closing the project ([#736](https://github.com/planispan/planispan/issues/736)) ([7869020](https://github.com/planispan/planispan/commit/7869020bf36587a8fe0a502884272b41ce51df8b)), closes [#723](https://github.com/planispan/planispan/issues/723)
* **viewer:** coalesce layer draws with Konva 10.13 ([#739](https://github.com/planispan/planispan/issues/739)) ([54d10d5](https://github.com/planispan/planispan/commit/54d10d59f01c47ca25eda590aa2192ccbf3e18f0))
* **viewer:** keep the wheel cache until pending input renders ([#741](https://github.com/planispan/planispan/issues/741)) ([77c2a76](https://github.com/planispan/planispan/commit/77c2a76cb5efb7a922d3d6122b3d950785357dee)), closes [#738](https://github.com/planispan/planispan/issues/738)


### Improved

* open projects and lazy dialogs sooner ([#732](https://github.com/planispan/planispan/issues/732)) ([5fe84fb](https://github.com/planispan/planispan/commit/5fe84fbb609b11849da20dace8215a69b8b5f7da))
* reduce viewer interaction and snapping work ([#733](https://github.com/planispan/planispan/issues/733)) ([a9aeb95](https://github.com/planispan/planispan/commit/a9aeb95378f198053c3715cd32f58a2f2ad3c664))
* reduce work when opening samples and processing large plans ([94f23be](https://github.com/planispan/planispan/commit/94f23be218d7eedef014a12de998b78bc5129cd7))
* speed up measurement exports without changing their results ([#731](https://github.com/planispan/planispan/issues/731)) ([bb59671](https://github.com/planispan/planispan/commit/bb59671f5b02630274981ec0452634be259a9b5b))

## [2.17.0](https://github.com/planispan/planispan/compare/v2.16.0...v2.17.0) (2026-12-17)


### Added

* **compare:** warn about different page sizes and fit to width ([#670](https://github.com/planispan/planispan/issues/670)) ([57b8cf6](https://github.com/planispan/planispan/commit/57b8cf61f28ce440ed4db88eb92e6477ed30c0fe)), closes [#497](https://github.com/planispan/planispan/issues/497)
* **help:** add a progressive guide with five local walkthroughs ([#672](https://github.com/planispan/planispan/issues/672)) ([438eb13](https://github.com/planispan/planispan/commit/438eb135870a1d77c6d4256911b2cf901071e04a)), closes [#617](https://github.com/planispan/planispan/issues/617)
* offer a safe reload when a web update is ready ([#715](https://github.com/planispan/planispan/issues/715)) ([1d8fd84](https://github.com/planispan/planispan/commit/1d8fd8498d79328864773053eba35b9372415722)), closes [#509](https://github.com/planispan/planispan/issues/509)
* open excluded measurements from export errors ([#716](https://github.com/planispan/planispan/issues/716)) ([2ae5849](https://github.com/planispan/planispan/commit/2ae58497738e6554ec1d34830329c443175191d6)), closes [#515](https://github.com/planispan/planispan/issues/515)
* **pdf:** open and back up plans up to 256 MiB ([#668](https://github.com/planispan/planispan/issues/668)) ([c4b5add](https://github.com/planispan/planispan/commit/c4b5addc7a8a87d0bc362de443d37ffd4513f462)), closes [#656](https://github.com/planispan/planispan/issues/656)
* **pdf:** unlock protected plans for viewing and measuring ([#671](https://github.com/planispan/planispan/issues/671)) ([6de9e27](https://github.com/planispan/planispan/commit/6de9e273ee7bb4cd1a79ea0f2d5c66f9b7629c3e)), closes [#655](https://github.com/planispan/planispan/issues/655)
* **projects:** import current and legacy backups by dropping them ([#669](https://github.com/planispan/planispan/issues/669)) ([9500e84](https://github.com/planispan/planispan/commit/9500e8452e07a08cbfd318ee0b1f39c707ab84d8)), closes [#508](https://github.com/planispan/planispan/issues/508)
* warn when a saved project is open in another tab ([#714](https://github.com/planispan/planispan/issues/714)) ([b46989f](https://github.com/planispan/planispan/commit/b46989f74d6621cc3f04a5afd727d054286301d0)), closes [#510](https://github.com/planispan/planispan/issues/510)


### Fixed

* **calibration:** keep non-finite references and clear errors on name edits ([#697](https://github.com/planispan/planispan/issues/697)) ([b19a353](https://github.com/planispan/planispan/commit/b19a3536e49b30f28d130f8de7063675f03891f8))
* **csv:** validate measurements and speed up classification exports ([#685](https://github.com/planispan/planispan/issues/685)) ([cd62bc2](https://github.com/planispan/planispan/commit/cd62bc261a83ef41a894bee546f6daad5ce21deb))
* **desktop:** clean up launch listener and stream large project writes ([#674](https://github.com/planispan/planispan/issues/674)) ([06fd9e1](https://github.com/planispan/planispan/commit/06fd9e153ca478054ab6f9bf5319ff758abb6c5e))
* **export:** handle spreadsheet edge cases in names and text ([#687](https://github.com/planispan/planispan/issues/687)) ([8771aea](https://github.com/planispan/planispan/commit/8771aea273c6684f9f5bc835ead0407583b60b52))
* **export:** release the annotated PDF download and tolerate pdf-lib changes ([#696](https://github.com/planispan/planispan/issues/696)) ([3ba1f7d](https://github.com/planispan/planispan/commit/3ba1f7d164d06d345b09eba0b7c038d191c8db0f))
* **export:** validate classification rates in the JSON export ([#686](https://github.com/planispan/planispan/issues/686)) ([120ce82](https://github.com/planispan/planispan/commit/120ce8280d84918477e36db54ade0e7241bd585a))
* guard invalid viewer scales and raster costs ([#704](https://github.com/planispan/planispan/issues/704)) ([dfaa419](https://github.com/planispan/planispan/commit/dfaa41904f5bec930b3c7c1a585ca697d072ff0a))
* **help:** keep video seeks, replay, and fullscreen in sync ([#681](https://github.com/planispan/planispan/issues/681)) ([2253959](https://github.com/planispan/planispan/commit/2253959646000d160b074e345383c26527f6fee6))
* **measurements:** refine count selection flow, context menu, and Move to icon ([#702](https://github.com/planispan/planispan/issues/702)) ([d0cceba](https://github.com/planispan/planispan/commit/d0ccebaed5bc8dc0dc6b3b504d2f7f1e2a39c1de))
* **measurements:** reset item rename state when the measurement changes ([#695](https://github.com/planispan/planispan/issues/695)) ([08f1c82](https://github.com/planispan/planispan/commit/08f1c82ab9c5e89b07f012f0b01f9adbb3d7b336))
* **pdf:** harden password prompt lifecycle and cancellation ([#680](https://github.com/planispan/planispan/issues/680)) ([d240a54](https://github.com/planispan/planispan/commit/d240a5402be20a18d0d2ead82f535c7965bbe193))
* **perf:** record page browser references in their own calibration ([#711](https://github.com/planispan/planispan/issues/711)) ([627c365](https://github.com/planispan/planispan/commit/627c365c889be50b42348da4822b9b0f0a16c240))
* **persistence:** adopt legacy sessions stored as plain Blobs ([#675](https://github.com/planispan/planispan/issues/675)) ([3ffd1f5](https://github.com/planispan/planispan/commit/3ffd1f5ee80da3c41162fb84f050d0a4903b13f3))
* **persistence:** fall back to the active PDF for the current project ([#676](https://github.com/planispan/planispan/issues/676)) ([c91d862](https://github.com/planispan/planispan/commit/c91d862b3bb82a813e807bb578a6258c84d9467f))
* **persistence:** reject legacy cutouts and validate V20 in one pass ([#684](https://github.com/planispan/planispan/issues/684)) ([7d0ad99](https://github.com/planispan/planispan/commit/7d0ad99cf43aa88b21216261c40128d11743d968))
* **persistence:** store one PDF copy per project and save metadata without rewriting it ([#677](https://github.com/planispan/planispan/issues/677)) ([802c5ef](https://github.com/planispan/planispan/commit/802c5effead5aeac2bdf26da8d96c8c5bd673750))
* **persistence:** track classification and geometry repairs independently ([#678](https://github.com/planispan/planispan/issues/678)) ([ef640b6](https://github.com/planispan/planispan/commit/ef640b67079e60101b49ad34ebb7eabea50458eb))
* **persistence:** validate restored undo history and store it incrementally ([#683](https://github.com/planispan/planispan/issues/683)) ([b1d3e2f](https://github.com/planispan/planispan/commit/b1d3e2f14c261dc452556a50d0f9c67534ebcdab))
* **plan-compare:** guard zero-width fit and release rendered pages ([#689](https://github.com/planispan/planispan/issues/689)) ([9a7bb1b](https://github.com/planispan/planispan/commit/9a7bb1b5a15c47b880da923c48b63ef9bf284a53))
* **pwa:** register the service worker even after the load event ([#690](https://github.com/planispan/planispan/issues/690)) ([9da4106](https://github.com/planispan/planispan/commit/9da4106a85b517846b9603207f6f20c4c5e313fa))
* **pwa:** serve suffix ranges and dedupe guide video downloads ([#682](https://github.com/planispan/planispan/issues/682)) ([1de836e](https://github.com/planispan/planispan/commit/1de836e7de19b8cea1fbb74269504773558f7d48))
* **services:** abort project file writable when write fails ([#673](https://github.com/planispan/planispan/issues/673)) ([e86243c](https://github.com/planispan/planispan/commit/e86243c7444fcda880a8dcccdb4aeb06c5588b3e))
* **services:** recover historical backups and report checksum errors clearly ([#679](https://github.com/planispan/planispan/issues/679)) ([30ba980](https://github.com/planispan/planispan/commit/30ba98035bd933f4c3c74a48f3cc3607f1fb36be))
* **takeoff:** batch the bundled measurement CSV and blank absent units ([#688](https://github.com/planispan/planispan/issues/688)) ([09b12c9](https://github.com/planispan/planispan/commit/09b12c930b47ae0021451ebb65fc11777c81f64d))
* **ui:** align reduced motion and touch geometry with the media queries ([#691](https://github.com/planispan/planispan/issues/691)) ([77af41d](https://github.com/planispan/planispan/commit/77af41df5949ccef0653e0c0370dd638e9be3780))
* **ui:** avoid Safari Cmd+, conflict for Settings shortcut ([#699](https://github.com/planispan/planispan/issues/699)) ([7c05bfe](https://github.com/planispan/planispan/commit/7c05bfe9fc06382d49d0ad118c68422a7fd5f61c))
* **ui:** normalize dividers between scales in Scales workspace ([#701](https://github.com/planispan/planispan/issues/701)) ([92ed3d9](https://github.com/planispan/planispan/commit/92ed3d9fe2cc6b5d9bb73ec75c4b38082980d774))
* **ui:** serve circular Planispan favicon and fix page icon links ([#698](https://github.com/planispan/planispan/issues/698)) ([5df443d](https://github.com/planispan/planispan/commit/5df443d0d37751cd217b11730f3b80ad49be0ec0))
* **viewer:** restore cursor visibility after pressing Cmd+. ([#700](https://github.com/planispan/planispan/issues/700)) ([d5a9fa5](https://github.com/planispan/planispan/commit/d5a9fa5b02856e49846d284703f044e30d42c7e9))


### Improved

* reuse page thumbnails and avoid list renders during zoom ([f1c6157](https://github.com/planispan/planispan/commit/f1c6157933f643cc0c2a25fc450bc105f039b25c))


### Documentation

* show how to measure a room in light and dark README demos ([#666](https://github.com/planispan/planispan/issues/666)) ([b094e54](https://github.com/planispan/planispan/commit/b094e54d7926765a78da05cafc33c4da94a05557))

## [2.16.0](https://github.com/planispan/planispan/compare/v2.15.1...v2.16.0) (2026-12-14)


### Added

* rebrand Plan Measure as Planispan ([#663](https://github.com/planispan/planispan/issues/663)) ([9afca2d](https://github.com/planispan/planispan/commit/9afca2d76df5acb3eeb523d0ac52809826077baf))


### Fixed

* show Planispan in the browser tab with app icon fallbacks ([#664](https://github.com/planispan/planispan/issues/664)) ([a5120ec](https://github.com/planispan/planispan/commit/a5120ec830ab18c4006c1037f59fdc28b63ddddf))

## [2.15.1](https://github.com/userfypp/plan-measure/compare/v2.15.0...v2.15.1) (2026-12-13)


### Added

* enable the wider sidebar by default ([#648](https://github.com/userfypp/plan-measure/issues/648)) ([01ee2ad](https://github.com/userfypp/plan-measure/commit/01ee2adcd9afe8caf3841dba65e12a4b458f194b))


### Fixed

* clarify inactive save status and storage-full errors ([#633](https://github.com/userfypp/plan-measure/issues/633)) ([6e560d4](https://github.com/userfypp/plan-measure/commit/6e560d414aeb7a12f5dc6297cb034c7ce0dc4253)), refs [#384](https://github.com/userfypp/plan-measure/issues/384)
* guard NaN drag deltas and segment projection overflow, and cover viewer geometry ([#642](https://github.com/userfypp/plan-measure/issues/642)) ([c421df5](https://github.com/userfypp/plan-measure/commit/c421df560602f19f5c146899e7fc29c8073a2a6a)), refs [#389](https://github.com/userfypp/plan-measure/issues/389)
* keep subtract area controls visible regardless of stylesheet order ([#645](https://github.com/userfypp/plan-measure/issues/645)) ([4a91870](https://github.com/userfypp/plan-measure/commit/4a918703e43294afa5eb9a7826e71340115ba321))
* keep the native pointer visible during Space pan and Pages shortcuts in Safari ([#650](https://github.com/userfypp/plan-measure/issues/650)) ([57e1c02](https://github.com/userfypp/plan-measure/commit/57e1c028867a9fa760fe6a13e70acdc7e122df12))
* make tooltips hoverable and clean up viewer shortcut policy ([#635](https://github.com/userfypp/plan-measure/issues/635)) ([f931870](https://github.com/userfypp/plan-measure/commit/f931870e78dfa0bd58b6d245d99a4fff87e1f2e2)), refs [#394](https://github.com/userfypp/plan-measure/issues/394)
* preserve symbol count review on failed commit and cache compare page on remount ([#634](https://github.com/userfypp/plan-measure/issues/634)) ([7718dc2](https://github.com/userfypp/plan-measure/commit/7718dc2f8eb4310b169b4a9a80a2b64eb95b1e7e)), refs [#516](https://github.com/userfypp/plan-measure/issues/516) [#517](https://github.com/userfypp/plan-measure/issues/517)
* preserve Textarea aria-invalid and Select labelledBy ([#631](https://github.com/userfypp/plan-measure/issues/631)) ([94cac21](https://github.com/userfypp/plan-measure/commit/94cac21831a2ec0eea67311dcd522a00caed06db)), refs [#395](https://github.com/userfypp/plan-measure/issues/395)
* **release:** support refs footers in changelog parsing ([#652](https://github.com/userfypp/plan-measure/issues/652)) ([7ffe4ea](https://github.com/userfypp/plan-measure/commit/7ffe4ea47809af48e2c0e98a3b1f931ecb8f8442))
* **release:** support refs footers in in-app release notes ([#654](https://github.com/userfypp/plan-measure/issues/654)) ([1842b95](https://github.com/userfypp/plan-measure/commit/1842b9522bd3f4dff54a883af663c3afc91bb2c1))
* report overflow in CustomRatioDialog and omit sign on zero ScaleCheck ([#632](https://github.com/userfypp/plan-measure/issues/632)) ([191f56d](https://github.com/userfypp/plan-measure/commit/191f56d40a418635b08af0e6ef36461cba9156e2)), refs [#392](https://github.com/userfypp/plan-measure/issues/392)
* synchronize software cursor on tool changes and overlays ([#636](https://github.com/userfypp/plan-measure/issues/636)) ([fe43ab1](https://github.com/userfypp/plan-measure/commit/fe43ab1659f4df56a64787ed41384fd3cbc245cf))
* use the native pointer throughout the PDF viewer ([#647](https://github.com/userfypp/plan-measure/issues/647)) ([ccea18a](https://github.com/userfypp/plan-measure/commit/ccea18acf7a49392ada3927f7d012db980229222))
* **viewer:** prevent Pages shortcut from typing into search ([#653](https://github.com/userfypp/plan-measure/issues/653)) ([80ec013](https://github.com/userfypp/plan-measure/commit/80ec013d4293ab8c6f76bfcec168087e91fabdc6))


### Improved

* respect saveData in idle preload and prefetch dialogs on intent ([#637](https://github.com/userfypp/plan-measure/issues/637)) ([a26aca3](https://github.com/userfypp/plan-measure/commit/a26aca3e463a8effd7d39b8d13c282fdc9e40298))


### Documentation

* **desktop:** document unsigned desktop installs and untested Windows/Linux builds ([#628](https://github.com/userfypp/plan-measure/issues/628)) ([059be91](https://github.com/userfypp/plan-measure/commit/059be91e93161f0d2f5ab5c261b61adf0a8cdb08))

## [2.15.0](https://github.com/userfypp/plan-measure/compare/v2.14.0...v2.15.0) (2026-12-12)


### Added

* add viewer right-click context menu with settings toggle ([#622](https://github.com/userfypp/plan-measure/issues/622)) ([22d20cd](https://github.com/userfypp/plan-measure/commit/22d20cd73f95f1f1d96337f56d46a8a0220e1a42))
* apply Snap and Ortho when dragging measurement vertices and scale references ([#603](https://github.com/userfypp/plan-measure/issues/603)) ([c2afd89](https://github.com/userfypp/plan-measure/commit/c2afd899176929d4d1dbe99a15f0216dc69e0a6d)), closes [#503](https://github.com/userfypp/plan-measure/issues/503)
* **desktop:** add optional Tauri v2 desktop build and native file bridge ([#614](https://github.com/userfypp/plan-measure/issues/614)) ([60efa6d](https://github.com/userfypp/plan-measure/commit/60efa6d024a5fc913ce1a5eafa3379f42e20071e))
* **drawing:** snap to vector PDF geometry via Web Worker ([#612](https://github.com/userfypp/plan-measure/issues/612)) ([14745e7](https://github.com/userfypp/plan-measure/commit/14745e74ad29379223afe6cb4bcfa26a0ddaff05)), closes [#596](https://github.com/userfypp/plan-measure/issues/596)
* **measurements:** add polygon cutouts to subtract interior areas ([#613](https://github.com/userfypp/plan-measure/issues/613)) ([0a9c07f](https://github.com/userfypp/plan-measure/commit/0a9c07f125e35b40dc725f5728a6c94cc7d7759b))
* open and save .planmeasure files directly on disk when supported ([#607](https://github.com/userfypp/plan-measure/issues/607)) ([17d0d7d](https://github.com/userfypp/plan-measure/commit/17d0d7dd0377af246053269b1441db51895a5b1b)), closes [#597](https://github.com/userfypp/plan-measure/issues/597)
* pan and pinch-zoom the plan on touch screens and Safari trackpads ([#606](https://github.com/userfypp/plan-measure/issues/606)) ([48f56ec](https://github.com/userfypp/plan-measure/commit/48f56ecf47949efaf5edfb2685b8351fe90e4759)), closes [#504](https://github.com/userfypp/plan-measure/issues/504)
* support polygon, rectangle, and ellipse area cutouts ([#621](https://github.com/userfypp/plan-measure/issues/621)) ([3f42c64](https://github.com/userfypp/plan-measure/commit/3f42c645a96cb5c97f93090b0238d545d141784c))
* **takeoff:** add waste percentage and slope factor to classification rates ([#609](https://github.com/userfypp/plan-measure/issues/609)) ([fdc699f](https://github.com/userfypp/plan-measure/commit/fdc699f4c85438cfb908d671b44db0e4a0fbcf5c)), closes [#595](https://github.com/userfypp/plan-measure/issues/595)
* **viewer:** render sharp viewport detail window at high zoom on large plans ([#610](https://github.com/userfypp/plan-measure/issues/610)) ([af32710](https://github.com/userfypp/plan-measure/commit/af327102193a2db9e25ba82966cd78add847ba62)), closes [#507](https://github.com/userfypp/plan-measure/issues/507)


### Fixed

* align the saved-session dialog and shortcut popover buttons with other dialogs ([#585](https://github.com/userfypp/plan-measure/issues/585)) ([8d32393](https://github.com/userfypp/plan-measure/commit/8d32393c35f0690fa89edbe4fb2ec7ab03a9e455)), closes [#500](https://github.com/userfypp/plan-measure/issues/500)
* **ci:** resolve Dependabot alerts in release-please-cli ([#624](https://github.com/userfypp/plan-measure/issues/624)) ([e5d8b3b](https://github.com/userfypp/plan-measure/commit/e5d8b3b25fbaa4cd61e95e76deb2cde02626ab35))
* darken field borders and pressed secondary text to meet WCAG contrast ([#587](https://github.com/userfypp/plan-measure/issues/587)) ([893d988](https://github.com/userfypp/plan-measure/commit/893d988c0c22bffb15b668fccaa4d6f5a7df8a0d))
* **deps:** pin the minimatch overrides to 11.0.10 ([#593](https://github.com/userfypp/plan-measure/issues/593)) ([1af46e7](https://github.com/userfypp/plan-measure/commit/1af46e7bed954b503b9d14505762923e1e5eda71))
* fire tool shortcuts on non-Latin keyboard layouts ([#506](https://github.com/userfypp/plan-measure/issues/506)) ([#586](https://github.com/userfypp/plan-measure/issues/586)) ([0e32655](https://github.com/userfypp/plan-measure/commit/0e32655764dc5bf4f68ba78e86174d7b571bd6dd))
* include Count item names in JSON, CSV, spreadsheet and annotated PDF exports ([#602](https://github.com/userfypp/plan-measure/issues/602)) ([6c55aaf](https://github.com/userfypp/plan-measure/commit/6c55aafd0587c52f9635e5a779b763c67ad90d40)), closes [#514](https://github.com/userfypp/plan-measure/issues/514)
* normalize wheel zoom and pan for line- and page-based mouse wheels ([#601](https://github.com/userfypp/plan-measure/issues/601)) ([4ea8f53](https://github.com/userfypp/plan-measure/commit/4ea8f53f0a2a05c1521b02b2657b7a966d5a2f4a)), closes [#502](https://github.com/userfypp/plan-measure/issues/502)
* stop Find similar when Compare starts ([#573](https://github.com/userfypp/plan-measure/issues/573)) ([11b141c](https://github.com/userfypp/plan-measure/commit/11b141cbc6fb5d3920446b3cf78eb781079aed86))
* stop the viewer dock fade when the system asks for reduced motion ([#577](https://github.com/userfypp/plan-measure/issues/577)) ([9679512](https://github.com/userfypp/plan-measure/commit/9679512eeb0c97cdec29bdcd3dad19b9f78746dc))
* warn in JSON export when cost, derived area or volume is unavailable ([#571](https://github.com/userfypp/plan-measure/issues/571)) ([5e61e96](https://github.com/userfypp/plan-measure/commit/5e61e96ae7d7f73fd214c80ab49e6431ccfe3785))


### Improved

* defer workspace panels and keyboard authoring, drop V1 CSS aliases ([#618](https://github.com/userfypp/plan-measure/issues/618)) ([9a7ae8d](https://github.com/userfypp/plan-measure/commit/9a7ae8d5ed44191d2a0c5c93ca61e3bcd1c7a933))
* reuse unaffected labels, optimize culling and snap-index work ([#619](https://github.com/userfypp/plan-measure/issues/619)) ([ba7a8a5](https://github.com/userfypp/plan-measure/commit/ba7a8a5a66fdc7243119bf497cacf654d518ad14))
* skip redundant PDF blob copies and reduce PageBrowser scroll work ([#620](https://github.com/userfypp/plan-measure/issues/620)) ([4d9be66](https://github.com/userfypp/plan-measure/commit/4d9be6659516296b253004cd2268adecc2f3ae9a))


### Documentation

* say what perf: and revert: release ([#574](https://github.com/userfypp/plan-measure/issues/574)) ([ba27728](https://github.com/userfypp/plan-measure/commit/ba2772899bdb52610a0b3f050fbb348468ea44a0))
* update README screenshot and align assets with monochrome palette ([#623](https://github.com/userfypp/plan-measure/issues/623)) ([9a1df6d](https://github.com/userfypp/plan-measure/commit/9a1df6d41f961102e27adcc13af2622241771c45))

## [2.14.0](https://github.com/userfypp/plan-measure/compare/v2.13.0...v2.14.0) (2026-11-25)


### Added

* **count:** select a single count item from the plan and act on it from the toolbar ([11d9ba1](https://github.com/userfypp/plan-measure/commit/11d9ba1b02cbbc3845b2584047824940cb47eb17))
* refresh the brand with a new logo, app icon and README ([#486](https://github.com/userfypp/plan-measure/issues/486)) ([503c7d8](https://github.com/userfypp/plan-measure/commit/503c7d88b2d17fba4557875e4689c7c1a4adc9d7))
* **settings:** show a fixed label preview in Measurements ([11d9ba1](https://github.com/userfypp/plan-measure/commit/11d9ba1b02cbbc3845b2584047824940cb47eb17))
* **viewer:** turn the debug overlay into a diagnostics panel at the bottom right ([11d9ba1](https://github.com/userfypp/plan-measure/commit/11d9ba1b02cbbc3845b2584047824940cb47eb17))


### Fixed

* **count:** allow retrying Find similar after an error ([#526](https://github.com/userfypp/plan-measure/issues/526)) ([44bd9c9](https://github.com/userfypp/plan-measure/commit/44bd9c95d36c7d55fa898c191307b3a8561a13ee))
* **deps:** pin the minimatch overrides to exact versions ([#525](https://github.com/userfypp/plan-measure/issues/525)) ([40f5671](https://github.com/userfypp/plan-measure/commit/40f56715e967783fe66948bc614a671b66fcecfa))
* end Find similar and Compare when the plan closes or changes ([#548](https://github.com/userfypp/plan-measure/issues/548)) ([c191235](https://github.com/userfypp/plan-measure/commit/c191235c18ef5f34740d6453266bee3ca11bd7fb))
* ignore accents when searching measurement names ([#565](https://github.com/userfypp/plan-measure/issues/565)) ([3559fcd](https://github.com/userfypp/plan-measure/commit/3559fcdf7dd835fd1514896aa18c1b5d7f4eddc4))
* ignore undo and redo shortcuts while a dialog is open ([#542](https://github.com/userfypp/plan-measure/issues/542)) ([6afb831](https://github.com/userfypp/plan-measure/commit/6afb831e215172445607ade048123cdec98b1544))
* keep dialogs and popovers open when Escape ends an IME composition ([#561](https://github.com/userfypp/plan-measure/issues/561)) ([4840f26](https://github.com/userfypp/plan-measure/commit/4840f268ea037a6b428415aa02ac14d7875a0930))
* keep Save note disabled when only surrounding spaces change ([#557](https://github.com/userfypp/plan-measure/issues/557)) ([0d2ec6a](https://github.com/userfypp/plan-measure/commit/0d2ec6a319691b1e4dd79c2bc4e7b3e0b6a5f5a0))
* let Alt, Ctrl and Cmd arrow keys pass through the measurement list ([#567](https://github.com/userfypp/plan-measure/issues/567)) ([aa67c85](https://github.com/userfypp/plan-measure/commit/aa67c85e50adf1f5c4b40276c03d341a49b299f3))
* name the invalid measurements that block a spreadsheet export ([#551](https://github.com/userfypp/plan-measure/issues/551)) ([40a5d40](https://github.com/userfypp/plan-measure/commit/40a5d407cc72d69d37a9098dac26d9e2522fa967))
* report failure for template, rate and bulk edits without a project ([#554](https://github.com/userfypp/plan-measure/issues/554)) ([2d19db1](https://github.com/userfypp/plan-measure/commit/2d19db1a548b83a94721c81e77f4a2dd02b30f72))
* reposition a popover when its content changes size ([#549](https://github.com/userfypp/plan-measure/issues/549)) ([6566f1d](https://github.com/userfypp/plan-measure/commit/6566f1da64e95ac469c0a82e91a99024b6e1677d))
* **settings:** reject oversized settings files on import ([#529](https://github.com/userfypp/plan-measure/issues/529)) ([4c49547](https://github.com/userfypp/plan-measure/commit/4c49547ba3ad47624a377f87a343a2dd69b2680d))
* stop Compare alignment when the comparison reloads ([#547](https://github.com/userfypp/plan-measure/issues/547)) ([0a44fb2](https://github.com/userfypp/plan-measure/commit/0a44fb2b0ab261755958ed3cd082a5b8619cf7bb))
* synchronize Pages selection after external navigation ([#522](https://github.com/userfypp/plan-measure/issues/522)) ([4340a69](https://github.com/userfypp/plan-measure/commit/4340a6973740354f4a01a8a8ccd88f9179719171))
* **ui:** align the workspace module menu with its trigger ([11d9ba1](https://github.com/userfypp/plan-measure/commit/11d9ba1b02cbbc3845b2584047824940cb47eb17))


### Improved

* **size:** lazy-load the count item toolbar and diagnostics, and rework the size check ([11d9ba1](https://github.com/userfypp/plan-measure/commit/11d9ba1b02cbbc3845b2584047824940cb47eb17))


### Documentation

* classify issues by labels only and add a Where to start section ([#540](https://github.com/userfypp/plan-measure/issues/540)) ([7dcbabf](https://github.com/userfypp/plan-measure/commit/7dcbabfa896ad757875f12f1d476ceea694390a0))
* describe the seven issue groups and add them to the roadmap ([#539](https://github.com/userfypp/plan-measure/issues/539)) ([ad1972a](https://github.com/userfypp/plan-measure/commit/ad1972af0ed35c9740945ab32463504100d696df))
* **readme:** link to the issue list without sub-issues ([#523](https://github.com/userfypp/plan-measure/issues/523)) ([303ac77](https://github.com/userfypp/plan-measure/commit/303ac77ed14b69cfb67a09cb662e4ad61e2398bc))
* refresh CONTRIBUTING and the roadmap ([#541](https://github.com/userfypp/plan-measure/issues/541)) ([2c178bd](https://github.com/userfypp/plan-measure/commit/2c178bd2dd8ced3ae505ee6d678ca13d7eb68799))
* refresh README screenshot and rewrite its copy ([#485](https://github.com/userfypp/plan-measure/issues/485)) ([6e31e21](https://github.com/userfypp/plan-measure/commit/6e31e21294ebaab2a862b19fbebd5714b4fb0e64))
* **roadmap:** point the test coverage section to the parent issue ([#521](https://github.com/userfypp/plan-measure/issues/521)) ([11508c8](https://github.com/userfypp/plan-measure/commit/11508c8c9463242a8c8c5c11cd3e123b46925518))

## [2.13.0](https://github.com/userfypp/plan-measure/compare/v2.12.0...v2.13.0) (2026-11-10)


### Added

* **app:** add a "What's new" button with the latest release notes to the start screen ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))
* **count:** find and count similar symbols on a page ([#476](https://github.com/userfypp/plan-measure/issues/476)) ([85f9add](https://github.com/userfypp/plan-measure/commit/85f9add4e8f34ee257665a2b83f12b4975045113)), closes [#322](https://github.com/userfypp/plan-measure/issues/322)
* **export:** explain confusing export settings with help tooltips ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))
* make the app installable and usable offline ([#480](https://github.com/userfypp/plan-measure/issues/480)) ([faaa585](https://github.com/userfypp/plan-measure/commit/faaa58583c0afc30e6074d1455d026c7c23d20ad)), closes [#257](https://github.com/userfypp/plan-measure/issues/257)
* **settings:** add drawing settings and Find similar shortcuts, with live tooltips ([#482](https://github.com/userfypp/plan-measure/issues/482)) ([7206277](https://github.com/userfypp/plan-measure/commit/720627773d0ed8873d75f9cb4e3def4f98007c5b))
* **viewer:** let users move measurement labels ([#478](https://github.com/userfypp/plan-measure/issues/478)) ([c60e250](https://github.com/userfypp/plan-measure/commit/c60e25074d9b0d32a5faab73d379791c411bf363)), closes [#289](https://github.com/userfypp/plan-measure/issues/289)


### Fixed

* **export:** validate ODS sheet names like XLSX ([7ab0dc1](https://github.com/userfypp/plan-measure/commit/7ab0dc1a26af5fb9a1ec0292750afd01732d5036))
* **export:** write CSV, XLSX and ODS numbers with 15 significant digits ([7ab0dc1](https://github.com/userfypp/plan-measure/commit/7ab0dc1a26af5fb9a1ec0292750afd01732d5036))
* **measurements:** redesign the details panel and add a Move to… icon with a matching outline ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))
* **measurements:** rename items in a count list and show their names as labels on the plan ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))
* **pages:** align the Pages menu with the side menu and polish page renaming ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))
* **settings:** prevent the thousands and decimal separators from matching ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))
* **shortcuts:** make Esc step back one level at a time ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))
* **takeoff:** group Count digits with the app's thousands separator ([7ab0dc1](https://github.com/userfypp/plan-measure/commit/7ab0dc1a26af5fb9a1ec0292750afd01732d5036))
* **takeoff:** keep shortcuts working after changing the breakdown ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))
* **ui:** align the Classify and feedback tooltips with the rest of the app ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))
* **ui:** keep full hitboxes and even spacing on What's new and Items actions ([#481](https://github.com/userfypp/plan-measure/issues/481)) ([e86e99b](https://github.com/userfypp/plan-measure/commit/e86e99b5ddccf5b101dbead6d435c6fe09f1eac7))
* **ui:** keep the app bar, dock and Settings usable on phones ([#477](https://github.com/userfypp/plan-measure/issues/477)) ([8f54afd](https://github.com/userfypp/plan-measure/commit/8f54afded60d75f323dfcdd476edc0b04721e5bc))
* **ui:** make Tab navigation work in Safari as it does in Chrome ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))
* **viewer:** render scanned plans with CCITT, JBIG2 or JPEG 2000 images ([#470](https://github.com/userfypp/plan-measure/issues/470)) ([dfdddc5](https://github.com/userfypp/plan-measure/commit/dfdddc5695d99bd62b423f9c37c6ff79a9d707b2))
* **viewer:** stop clipping the ring of the cloud colour swatch ([9e12a7e](https://github.com/userfypp/plan-measure/commit/9e12a7e4a03903e7ec59720b367996ced15fb2e5))

## [2.12.0](https://github.com/userfypp/plan-measure/compare/v2.11.4...v2.12.0) (2026-11-06)


### Added

* **classification:** add derived quantities per classification value ([65b82e2](https://github.com/userfypp/plan-measure/commit/65b82e2c194b8f9d19ca741a9c35af627eca98b7))
* keep the undo history across reloads and crash recovery ([#458](https://github.com/userfypp/plan-measure/issues/458)) ([18d927e](https://github.com/userfypp/plan-measure/commit/18d927ec9e1e5f31134c4052fda64d372e010712))
* **pricing:** add unit prices with one currency per project ([65b82e2](https://github.com/userfypp/plan-measure/commit/65b82e2c194b8f9d19ca741a9c35af627eca98b7))
* **project:** detect a corrupted PDF in project files with an optional SHA-256 ([eaf120e](https://github.com/userfypp/plan-measure/commit/eaf120eae8bd68b8b7f96704bb06d4acb2597e7f))
* **settings:** group a project's settings in a labelled Project box and open on the first available tab ([e7b866e](https://github.com/userfypp/plan-measure/commit/e7b866eb304fbfcb580d6a7aee0c4fec3cb44006))
* **settings:** set default measurement filters per project ([e7b866e](https://github.com/userfypp/plan-measure/commit/e7b866eb304fbfcb580d6a7aee0c4fec3cb44006))
* **shortcuts:** add Default, Legacy, Keyboard first, Left hand, Right hand and Essentials presets ([999449f](https://github.com/userfypp/plan-measure/commit/999449fffa78ce4328f17556737bab65bd26e14b))
* **shortcuts:** customize every keyboard shortcut in Settings ([999449f](https://github.com/userfypp/plan-measure/commit/999449fffa78ce4328f17556737bab65bd26e14b))


### Fixed

* **deps:** override minimatch to ^11.0.4 (GHSA-g3hv-75wg-m249) ([#465](https://github.com/userfypp/plan-measure/issues/465)) ([906d89a](https://github.com/userfypp/plan-measure/commit/906d89af2e8cd78685529145b0dc5c1f4b9e2072))
* dismiss the visible tooltip with Escape without moving focus ([#455](https://github.com/userfypp/plan-measure/issues/455)) ([e95cba7](https://github.com/userfypp/plan-measure/commit/e95cba7d56684175d7ccd4fe30d78124469c60a5))
* **measurements:** use one eye icon everywhere and space the filter count evenly ([e7b866e](https://github.com/userfypp/plan-measure/commit/e7b866eb304fbfcb580d6a7aee0c4fec3cb44006))
* **persistence:** reject sessions with an empty PDF name or a negative PDF size ([eaf120e](https://github.com/userfypp/plan-measure/commit/eaf120eae8bd68b8b7f96704bb06d4acb2597e7f))
* place the Current badge beside the open arrow in the project menus ([05eb4d9](https://github.com/userfypp/plan-measure/commit/05eb4d930809ec24db750a3497d3bcf851818449))
* **projects:** keep the last PDF copy and let projects without a PDF be discarded ([eaf120e](https://github.com/userfypp/plan-measure/commit/eaf120eae8bd68b8b7f96704bb06d4acb2597e7f))
* reject measurement names made only of zero-width characters ([8f1e5f9](https://github.com/userfypp/plan-measure/commit/8f1e5f96ec85305c78c2d86415046c96daaf80a6))
* restore tooltips on buttons and menus and round the scrollbar ends ([e7b866e](https://github.com/userfypp/plan-measure/commit/e7b866eb304fbfcb580d6a7aee0c4fec3cb44006))
* **session:** clamp UPDATE_PAGE to a whole page and cover page and scale rejections ([#460](https://github.com/userfypp/plan-measure/issues/460)) ([1253b4d](https://github.com/userfypp/plan-measure/commit/1253b4dde9e7a147139f4fafd5d51b94d9dbb868))
* **settings:** even out nav item spacing and polish the Accessibility icon ([#457](https://github.com/userfypp/plan-measure/issues/457)) ([845e797](https://github.com/userfypp/plan-measure/commit/845e797d1ce106f313d3df0c55a54cc6b58b9576))
* **settings:** frame every dialog with a rule under the title and above the footer ([e7b866e](https://github.com/userfypp/plan-measure/commit/e7b866eb304fbfcb580d6a7aee0c4fec3cb44006))
* **settings:** open dialogs without a focus ring until Tab is pressed, also in Safari ([e7b866e](https://github.com/userfypp/plan-measure/commit/e7b866eb304fbfcb580d6a7aee0c4fec3cb44006))
* stop a tooltip opening with the Projects dialog ([05eb4d9](https://github.com/userfypp/plan-measure/commit/05eb4d930809ec24db750a3497d3bcf851818449))
* **ui:** stop tooltips and focus rings appearing after closing a menu with Esc ([65b82e2](https://github.com/userfypp/plan-measure/commit/65b82e2c194b8f9d19ca741a9c35af627eca98b7))
* validate hexToRgb input ([#450](https://github.com/userfypp/plan-measure/issues/450)) ([4331ca0](https://github.com/userfypp/plan-measure/commit/4331ca0b610930d280f7520e59cf3ba8839e172a))


### Improved

* **measurements:** render the list in half-overscan steps and move the scroll hover marker once per frame ([e7b866e](https://github.com/userfypp/plan-measure/commit/e7b866eb304fbfcb580d6a7aee0c4fec3cb44006))


### Documentation

* mark good first issues in the roadmap ([#456](https://github.com/userfypp/plan-measure/issues/456)) ([c4bb3ef](https://github.com/userfypp/plan-measure/commit/c4bb3efd8b186d4d5f4b29f3d8dcc450ae8ac025))

## [2.11.4](https://github.com/userfypp/plan-measure/compare/v2.11.3...v2.11.4) (2026-10-30)


### Fixed

* apply a lower maximum zoom to the current view at once ([#428](https://github.com/userfypp/plan-measure/issues/428)) ([6f9f3e9](https://github.com/userfypp/plan-measure/commit/6f9f3e964b5893d91eb490bf4c2e2133e4640088))
* draw the page grid wherever the view is on large pages ([#440](https://github.com/userfypp/plan-measure/issues/440)) ([c4af64b](https://github.com/userfypp/plan-measure/commit/c4af64b8e9f8732ef3b9c0102772fa1420d0017a))
* ignore right and middle clicks when selecting a measurement ([#429](https://github.com/userfypp/plan-measure/issues/429)) ([a91f1df](https://github.com/userfypp/plan-measure/commit/a91f1df2532100226e01fb14ebf35903a0eb4ea4))
* keep measurement group keys unique for imported classification IDs ([#427](https://github.com/userfypp/plan-measure/issues/427)) ([e16a893](https://github.com/userfypp/plan-measure/commit/e16a893839ce12da85434b27c66802a69c32530f))
* keep the page window in range for negative scroll positions ([#435](https://github.com/userfypp/plan-measure/issues/435)) ([7d59458](https://github.com/userfypp/plan-measure/commit/7d59458760091516f221400b45c033e5610ba7b6))
* show the PDF size limit and storage use in MiB ([#431](https://github.com/userfypp/plan-measure/issues/431)) ([89d069f](https://github.com/userfypp/plan-measure/commit/89d069fcbdb89c9ca402a0742c5fc23698d9b446))
* stop describing the Measurements list as the current page only ([#432](https://github.com/userfypp/plan-measure/issues/432)) ([20946a4](https://github.com/userfypp/plan-measure/commit/20946a4ba064d5a669bccbbe40c22bc827a5c118))
* stop failed read and discard transactions from raising unhandled rejections ([#414](https://github.com/userfypp/plan-measure/issues/414)) ([7c37799](https://github.com/userfypp/plan-measure/commit/7c37799291f733f6adf90e1124ada438cbbd7cf5))


### Documentation

* bring the roadmap up to date and point the architecture checks to CONTRIBUTING ([#436](https://github.com/userfypp/plan-measure/issues/436)) ([9a788c4](https://github.com/userfypp/plan-measure/commit/9a788c4621264ff0f767d4d96110a9b7162cbf22))
* correct the FPS target status in the performance guide ([#430](https://github.com/userfypp/plan-measure/issues/430)) ([3463b1f](https://github.com/userfypp/plan-measure/commit/3463b1f4b04bd0583f37a1ea85a3ea72f50d3337))

## [2.11.3](https://github.com/userfypp/plan-measure/compare/v2.11.2...v2.11.3) (2026-10-28)


### Fixed

* add no Undo step when a command changes nothing ([#408](https://github.com/userfypp/plan-measure/issues/408)) ([d4780d1](https://github.com/userfypp/plan-measure/commit/d4780d13e37d06887f98554edda8b1c25356b620)), closes [#374](https://github.com/userfypp/plan-measure/issues/374)
* flag recovered Lines with coincident endpoints for repair in exports ([#372](https://github.com/userfypp/plan-measure/issues/372)) ([9a2bca7](https://github.com/userfypp/plan-measure/commit/9a2bca7b26959c74e61e548ed84a2b88bba558d1))
* keep cloud alpha colors valid for NaN opacity ([#402](https://github.com/userfypp/plan-measure/issues/402)) ([54fb67f](https://github.com/userfypp/plan-measure/commit/54fb67f30e7fc90f65c0d2de6966f55e16dc45a8))
* keep the annotated PDF export working for cloud names outside Latin-1 ([#407](https://github.com/userfypp/plan-measure/issues/407)) ([690971c](https://github.com/userfypp/plan-measure/commit/690971c505d7c56abff7264ee3f71d3cf0d99424)), closes [#373](https://github.com/userfypp/plan-measure/issues/373)


### Documentation

* add the test coverage issues and refresh the roadmap ([#401](https://github.com/userfypp/plan-measure/issues/401)) ([c4c49c5](https://github.com/userfypp/plan-measure/commit/c4c49c5ff63cd92bd57acc6e227281cb8abc6fc8))
* make the user guide's measurement section easier to scan ([#409](https://github.com/userfypp/plan-measure/issues/409)) ([5b64df9](https://github.com/userfypp/plan-measure/commit/5b64df9a83d76c5717e3088886872228a073f5e2))
* reorganize the roadmap in tables and add contributor credits ([#369](https://github.com/userfypp/plan-measure/issues/369)) ([1fb99fc](https://github.com/userfypp/plan-measure/commit/1fb99fc69edfa9bc11aad4d9880b1fafa344eaac))

## [2.11.2](https://github.com/userfypp/plan-measure/compare/v2.11.1...v2.11.2) (2026-10-26)


### Fixed

* ask for a reload when a cached module dependency failure blocks Retry ([#361](https://github.com/userfypp/plan-measure/issues/361)) ([cd06bd1](https://github.com/userfypp/plan-measure/commit/cd06bd11ae471b36ebbc3989ff13f8d32581b5b4)), closes [#250](https://github.com/userfypp/plan-measure/issues/250)
* close the gaps in the group button icon lines ([6142aa7](https://github.com/userfypp/plan-measure/commit/6142aa7fa47b56b4c0b9d6a0d87e65c0ecfb8814))
* complete short Lines when Finish on double-click is on ([#349](https://github.com/userfypp/plan-measure/issues/349)) ([b50373a](https://github.com/userfypp/plan-measure/commit/b50373aebacad2083c4f7b4b71c1eea006783f20)), closes [#294](https://github.com/userfypp/plan-measure/issues/294)
* keep Redo when a scale is saved with its current ratio ([#360](https://github.com/userfypp/plan-measure/issues/360)) ([a8fdaf4](https://github.com/userfypp/plan-measure/commit/a8fdaf4ae0d9215a3707e0bd94ae2a4966890d9a)), closes [#276](https://github.com/userfypp/plan-measure/issues/276)
* keep the handle hit area independent of Handle size ([#348](https://github.com/userfypp/plan-measure/issues/348)) ([61e72f2](https://github.com/userfypp/plan-measure/commit/61e72f27c7fb9afb1e2fcd837b37f06db3910bf8)), closes [#297](https://github.com/userfypp/plan-measure/issues/297)
* keep the selection when a pan leaves the viewer ([#350](https://github.com/userfypp/plan-measure/issues/350)) ([ae345bd](https://github.com/userfypp/plan-measure/commit/ae345bd16e4d20cadaf9f3eb1547d26f2c5e6d56)), closes [#305](https://github.com/userfypp/plan-measure/issues/305)
* let users choose how long tooltips take to appear ([ec8bcb5](https://github.com/userfypp/plan-measure/commit/ec8bcb5956edfceeff2d767762ab9aca0fb8202a))
* snap to the visible outline of a Cloud ([#351](https://github.com/userfypp/plan-measure/issues/351)) ([68c4137](https://github.com/userfypp/plan-measure/commit/68c41376cfb2167a6045d29d1a5c17b967c8280f)), closes [#264](https://github.com/userfypp/plan-measure/issues/264)
* trim the existing undo history when its limit is lowered ([#346](https://github.com/userfypp/plan-measure/issues/346)) ([498b298](https://github.com/userfypp/plan-measure/commit/498b298d61dca6baf1614d37110bfc6258ee0f16)), closes [#299](https://github.com/userfypp/plan-measure/issues/299)


### Improved

* preload the measurement filters on hover and first at idle ([6142aa7](https://github.com/userfypp/plan-measure/commit/6142aa7fa47b56b4c0b9d6a0d87e65c0ecfb8814))

## [2.11.1](https://github.com/userfypp/plan-measure/compare/v2.11.0...v2.11.1) (2026-10-18)


### Fixed

* accept a polygon area whose doubled value overflows ([#328](https://github.com/userfypp/plan-measure/issues/328)) ([4215e04](https://github.com/userfypp/plan-measure/commit/4215e04fd0b1377f23744ae9db3b5208a840e4ae)), closes [#268](https://github.com/userfypp/plan-measure/issues/268)
* avoid a label layout stall at extreme coordinates ([#340](https://github.com/userfypp/plan-measure/issues/340)) ([3cedb0d](https://github.com/userfypp/plan-measure/commit/3cedb0d31459081f721deb47a8f66c2a0bab5614)), closes [#271](https://github.com/userfypp/plan-measure/issues/271)
* cap the width of long scale names in menus and on the plan ([#319](https://github.com/userfypp/plan-measure/issues/319)) ([8a22341](https://github.com/userfypp/plan-measure/commit/8a22341e5c9ceafd63ab26342a014b6bc917fb54))
* copy a scale with an extreme factor to another page ([#330](https://github.com/userfypp/plan-measure/issues/330)) ([97b80de](https://github.com/userfypp/plan-measure/commit/97b80de6fa445ebaeee4a42b48d4e63821b22449)), closes [#273](https://github.com/userfypp/plan-measure/issues/273)
* flag a measurement that converts to zero in the display or export unit ([#329](https://github.com/userfypp/plan-measure/issues/329)) ([ca335d1](https://github.com/userfypp/plan-measure/commit/ca335d1c40b3c0cc8caf243995f05de78f5bb99d)), closes [#269](https://github.com/userfypp/plan-measure/issues/269)
* include appearance, keyboard authoring and confirmations in the settings file ([#342](https://github.com/userfypp/plan-measure/issues/342)) ([65ec680](https://github.com/userfypp/plan-measure/commit/65ec680ffc97660a8e73f9536026af04fc82f259)), closes [#301](https://github.com/userfypp/plan-measure/issues/301)
* keep a polygon area that opposing X/Y scales would underflow ([#331](https://github.com/userfypp/plan-measure/issues/331)) ([decc806](https://github.com/userfypp/plan-measure/commit/decc806efdd5cac32b5b2529d298cd71af861a9c)), closes [#307](https://github.com/userfypp/plan-measure/issues/307)
* keep Cloud scallops outward at large coordinates ([#334](https://github.com/userfypp/plan-measure/issues/334)) ([e599538](https://github.com/userfypp/plan-measure/commit/e599538a7736e640f6e45f78b37b62a0ac52e324)), closes [#274](https://github.com/userfypp/plan-measure/issues/274)
* keep device preferences when a settings file has an invalid preferences list ([#337](https://github.com/userfypp/plan-measure/issues/337)) ([6a56c38](https://github.com/userfypp/plan-measure/commit/6a56c382958aa5a174d88716ed1c23c8683c306e)), closes [#298](https://github.com/userfypp/plan-measure/issues/298)
* keep PDF rasters within the pixel budget ([#336](https://github.com/userfypp/plan-measure/issues/336)) ([db959b5](https://github.com/userfypp/plan-measure/commit/db959b5f7a01357e5551896d29b9e0d26ec9c85e)), closes [#306](https://github.com/userfypp/plan-measure/issues/306) [#270](https://github.com/userfypp/plan-measure/issues/270)
* keep Redo when a scale, dimension or value is saved with its same name ([#325](https://github.com/userfypp/plan-measure/issues/325)) ([c318123](https://github.com/userfypp/plan-measure/commit/c318123ced468451ae3f9f1babd52af67a6e4fa3)), closes [#262](https://github.com/userfypp/plan-measure/issues/262)
* keep text editors open while Enter confirms an IME composition ([#339](https://github.com/userfypp/plan-measure/issues/339)) ([8a6abac](https://github.com/userfypp/plan-measure/commit/8a6abac5a857a90052078158bf1bdacc1bcad268)), closes [#265](https://github.com/userfypp/plan-measure/issues/265)
* keep the area of an ellipse when its radius times a scale underflows ([#327](https://github.com/userfypp/plan-measure/issues/327)) ([e850b7f](https://github.com/userfypp/plan-measure/commit/e850b7fb9a51e7145a6c82e8f011ead9b3e2f515)), closes [#267](https://github.com/userfypp/plan-measure/issues/267)
* keep the digits of very small scale ratios when saving a scale unchanged ([#326](https://github.com/userfypp/plan-measure/issues/326)) ([f62b483](https://github.com/userfypp/plan-measure/commit/f62b48368e4fbf3d0a6936d7c4d8f7a37b620712)), closes [#266](https://github.com/userfypp/plan-measure/issues/266)
* refresh canvas labels when the number separators change ([#338](https://github.com/userfypp/plan-measure/issues/338)) ([73a6200](https://github.com/userfypp/plan-measure/commit/73a6200bbe9fda35987f6dee59668ed93df5e3ac)), closes [#293](https://github.com/userfypp/plan-measure/issues/293)
* show Repair required in a box preview whose side overflows ([#332](https://github.com/userfypp/plan-measure/issues/332)) ([06f135f](https://github.com/userfypp/plan-measure/commit/06f135fdd5c9c6ff38e637dc43d9bd2974de068e)), closes [#304](https://github.com/userfypp/plan-measure/issues/304)
* stop option names from activating their dropdown or switch ([#316](https://github.com/userfypp/plan-measure/issues/316)) ([1715f62](https://github.com/userfypp/plan-measure/commit/1715f62ca3b109cf892c75ee6d4ddce84208fdf7))
* stop Undo and Redo from leaving a missing label dimension in the… ([#324](https://github.com/userfypp/plan-measure/issues/324)) ([23f5726](https://github.com/userfypp/plan-measure/commit/23f5726a67eed32811df873117fa845870c9d5c1)), closes [#292](https://github.com/userfypp/plan-measure/issues/292)
* undo a group visibility change across pages in one step ([#341](https://github.com/userfypp/plan-measure/issues/341)) ([1cfe85f](https://github.com/userfypp/plan-measure/commit/1cfe85f838d973569bf61d06bba737a42f14f4b7)), closes [#263](https://github.com/userfypp/plan-measure/issues/263)


### Documentation

* refresh the roadmap with the open bugs and the planned Takeoff work ([#343](https://github.com/userfypp/plan-measure/issues/343)) ([886a922](https://github.com/userfypp/plan-measure/commit/886a922e91ce754d1c26308684915a89601f95f8))
* tighten the README, merge the release docs and enlarge the logo ([#318](https://github.com/userfypp/plan-measure/issues/318)) ([7c78913](https://github.com/userfypp/plan-measure/commit/7c789137e4b746bac245c96bb906eb7b07063c1b))

## [2.11.0](https://github.com/userfypp/plan-measure/compare/v2.10.0...v2.11.0) (2026-10-17)


### Added

* close the current project from the app bar to return to the start screen; a project that could not be saved asks before it is discarded ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* collapse a measurement group by clicking anywhere on its header ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* delete scales from the Scales panel ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* draw revision clouds without a scale and measure them only on request ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* edit one side of a rectangle or ellipse at a time ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* fade plans, menus, popovers, tooltips and the Pages panel in instead of flashing placeholders ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* filter measurements by this page, page, type, the active scale of the page on screen, classification (including unclassified), visibility and selection, with a count for each value ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* pick the color of measurement labels, which now stay readable over the plan ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* redesign the start screen ([#314](https://github.com/userfypp/plan-measure/issues/314)) ([a65f8c6](https://github.com/userfypp/plan-measure/commit/a65f8c6ce00e65879398bab0e29dc7a4b92185fb))
* replace the sample project with the Orchard House drawing set ([#312](https://github.com/userfypp/plan-measure/issues/312)) ([35def3e](https://github.com/userfypp/plan-measure/commit/35def3ee46cf2c7d41f1230544ce17e8adbe3321))


### Fixed

* ask for both X and Y distances before naming a new scale ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* calibrate the sample project's scales to their exact ratios ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* confirm before opening a saved project over a memory-only one ([#308](https://github.com/userfypp/plan-measure/issues/308)) ([0a78a81](https://github.com/userfypp/plan-measure/commit/0a78a816dcf33090f2710433ac9214d83828c473)), closes [#260](https://github.com/userfypp/plan-measure/issues/260)
* freeze the clock in the scale check export boundary test ([#313](https://github.com/userfypp/plan-measure/issues/313)) ([ea87c4e](https://github.com/userfypp/plan-measure/commit/ea87c4ec1a9cf72ee5c98f7c28d18f223fe41619))
* keep measurement drags from being cancelled before they end ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* keep neighbouring labels in place when a measurement is selected or confirmed ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* keep the keyboard cursor across tool changes and focus the plan after creating a scale ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* keep viewer dialogs above the keyboard help card and portrait page previews whole in the Pages panel ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* lock rectangle, ellipse and cloud in the tool rail until the page has a scale ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* open a PDF in memory after continuing without recovery ([#309](https://github.com/userfypp/plan-measure/issues/309)) ([46cfa73](https://github.com/userfypp/plan-measure/commit/46cfa73058977faed8bb154bf5259f27029c0ec6)), closes [#261](https://github.com/userfypp/plan-measure/issues/261)
* preview measurement labels with every number setting ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* select a measurement when clicking the empty space beside its eye ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* stack the start screen panels and tighten the Scales panel and measurement list alignment ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))


### Improved

* download less on startup by replacing SheetJS with a built-in XLSX writer and bundling only the canvas code the viewer uses ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* draw, select, drag and pan faster with large measurement sets by skipping unchanged measurements, labels and layer redraws ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* open plans without a loading state by preloading the viewer and PDF.js from the start screen ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* open the project library, settings, the Pages panel and other panels without placeholders ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))


### Documentation

* add a logo header to the README ([#311](https://github.com/userfypp/plan-measure/issues/311)) ([0ae0f7c](https://github.com/userfypp/plan-measure/commit/0ae0f7c6fdad55bf368d3d4c3dc856beefab8df3))
* document the canvas and panel performance rules and a checklist for new features ([8a7163f](https://github.com/userfypp/plan-measure/commit/8a7163f18cf67edf3fa949d5f46d97f9dbb9c5e0))
* refresh the README screenshot and remove unused screenshots ([#290](https://github.com/userfypp/plan-measure/issues/290)) ([194f2f5](https://github.com/userfypp/plan-measure/commit/194f2f51a6c0f862128703bb7a4b979e4d506395))

## [2.10.0](https://github.com/userfypp/plan-measure/compare/v2.9.1...v2.10.0) (2026-10-12)


### Added

* add rectangle, ellipse and revision cloud measurements ([#239](https://github.com/userfypp/plan-measure/issues/239)) ([820e495](https://github.com/userfypp/plan-measure/commit/820e495ab975f69f3f798274ebd73b7d27febfc4)), closes [#228](https://github.com/userfypp/plan-measure/issues/228)
* polish the UI with a design system, settings dialog and nested measurement groups ([#286](https://github.com/userfypp/plan-measure/issues/286)) ([5e998e7](https://github.com/userfypp/plan-measure/commit/5e998e70fd74d2f27d3c9f0945fa49433903f2dc))


### Fixed

* align the release baseline with the published v2.9.1 ([#288](https://github.com/userfypp/plan-measure/issues/288)) ([1fc8cbd](https://github.com/userfypp/plan-measure/commit/1fc8cbda9dd8697f3daa9b0f9665ef7753e9cdcd))
* bound cloud outlines and preserve scaled area precision ([#241](https://github.com/userfypp/plan-measure/issues/241)) ([5206a22](https://github.com/userfypp/plan-measure/commit/5206a222cd941a130c045321a4e37b40e50e1cbb))
* preserve unsaved data across project transitions ([#242](https://github.com/userfypp/plan-measure/issues/242)) ([f5b21bc](https://github.com/userfypp/plan-measure/commit/f5b21bcc8e81260605d91f21bc6dd99c7ef39492))
* recover module loading failures and keep tooltips visible ([#244](https://github.com/userfypp/plan-measure/issues/244)) ([ba0d583](https://github.com/userfypp/plan-measure/commit/ba0d583597efb13e9f82e5355908f67e5c9580a6))
* synchronize measurement editing with undo and redo ([#243](https://github.com/userfypp/plan-measure/issues/243)) ([fe3a6ff](https://github.com/userfypp/plan-measure/commit/fe3a6ffe4e8d1b1c502a1043bc2cfa6b8f180c65))


### Improved

* bound takeoff source and count item lists ([#245](https://github.com/userfypp/plan-measure/issues/245)) ([d66694e](https://github.com/userfypp/plan-measure/commit/d66694ee14c2268221493ed97d5e7077e749fa68))


### Documentation

* open the sample project from a ?sample=1 link and add contributor docs ([#258](https://github.com/userfypp/plan-measure/issues/258)) ([2d4becb](https://github.com/userfypp/plan-measure/commit/2d4becb348f24ab430a415a689e0b883c19c80fe))
* show README links as buttons ([#259](https://github.com/userfypp/plan-measure/issues/259)) ([ebfb62c](https://github.com/userfypp/plan-measure/commit/ebfb62c1a160ab2ef7bfd78a50e8012e093af766))
* update audit follow-ups ([#282](https://github.com/userfypp/plan-measure/issues/282)) ([e57c953](https://github.com/userfypp/plan-measure/commit/e57c953a99e0fadc1b58b82a9e936f9282bd98b7))

## [2.9.1](https://github.com/userfypp/plan-measure/compare/v2.9.0...v2.9.1) (2026-10-11)


### Added

* check scales against another known distance ([#225](https://github.com/userfypp/plan-measure/issues/225)) ([e137990](https://github.com/userfypp/plan-measure/commit/e137990b22599323ec40f12b9d2cd6dff562e6e4))
* **pages:** add a searchable page browser with thumbnails ([#226](https://github.com/userfypp/plan-measure/issues/226)) ([61aa0e0](https://github.com/userfypp/plan-measure/commit/61aa0e0ecc964e6ab5941dd71f18cccf4ab2c69c))
* show save status and quick backup access ([#223](https://github.com/userfypp/plan-measure/issues/223)) ([b9a5a68](https://github.com/userfypp/plan-measure/commit/b9a5a681c496a4ec29a369d48fdc67c8d5462483))


### Improved

* keep annotations static during wheel zoom and speed up annotated PDF export ([#227](https://github.com/userfypp/plan-measure/issues/227)) ([d0b2c2a](https://github.com/userfypp/plan-measure/commit/d0b2c2a90b8f5c41fdfca2fff54f8c2a6ae46f55))

## [2.9.0](https://github.com/userfypp/plan-measure/compare/v2.8.0...v2.9.0) (2026-10-10)


### Added

* add configurable takeoff summaries to data exports ([#218](https://github.com/userfypp/plan-measure/issues/218)) ([687bb93](https://github.com/userfypp/plan-measure/commit/687bb9347f01d4b55e7bdfdd66e759327cef42ba))
* add native item counting ([#222](https://github.com/userfypp/plan-measure/issues/222)) ([1a9c8a7](https://github.com/userfypp/plan-measure/commit/1a9c8a73f97ee116e62d6d441f7f944c19244103))
* **app:** add an editable sample project ([#217](https://github.com/userfypp/plan-measure/issues/217)) ([7749f99](https://github.com/userfypp/plan-measure/commit/7749f9981ee76dab0f6f22ce468f2b14ea6ec94b))
* open source measurements from takeoff totals ([#221](https://github.com/userfypp/plan-measure/issues/221)) ([7afa5f0](https://github.com/userfypp/plan-measure/commit/7afa5f057cfec26c330ef52be3e868123829526b))


### Fixed

* **takeoff:** improve visual hierarchy and compact layout ([#200](https://github.com/userfypp/plan-measure/issues/200)) ([c85cdb9](https://github.com/userfypp/plan-measure/commit/c85cdb90b2f4881caf0e732910d88f0c328f7f4d))


### Improved

* optimize annotation rendering and CSV export with performance regression tests ([#220](https://github.com/userfypp/plan-measure/issues/220)) ([a9d3c0c](https://github.com/userfypp/plan-measure/commit/a9d3c0c136845e4e05ce26aa070f4c59b714ab30))
* optimize measurement rendering, autosave, CSV export and startup loading ([#219](https://github.com/userfypp/plan-measure/issues/219)) ([c7eb89c](https://github.com/userfypp/plan-measure/commit/c7eb89cb7ad5f69210e06c25ec0be94f05a23c33))


### Documentation

* simplify and update repository documentation ([#198](https://github.com/userfypp/plan-measure/issues/198)) ([1e8bebe](https://github.com/userfypp/plan-measure/commit/1e8bebe7cf7c7abbe47c3017a45cfb2327b83b65))

## [2.8.0](https://github.com/userfypp/plan-measure/compare/v2.7.1...v2.8.0) (2026-10-08)


### Added

* add optional keyboard geometry creation and editing ([#187](https://github.com/userfypp/plan-measure/issues/187)) ([7e1d716](https://github.com/userfypp/plan-measure/commit/7e1d7161b0d9bf007bd49fe88b3ef96376583f8b))


### Fixed

* cancel measurement drags with Escape ([#191](https://github.com/userfypp/plan-measure/issues/191)) ([1845186](https://github.com/userfypp/plan-measure/commit/18451867b0b83db51b0766740a7e48391f46bc42))
* explain encrypted PDF annotation export failures ([#192](https://github.com/userfypp/plan-measure/issues/192)) ([147c1eb](https://github.com/userfypp/plan-measure/commit/147c1eb2dcbd800f7cff2bd6bdd07d5229f689c4))
* identify unsupported text in spreadsheet exports ([#195](https://github.com/userfypp/plan-measure/issues/195)) ([7de8db4](https://github.com/userfypp/plan-measure/commit/7de8db482d69cf23b099b50c62d5561f7d9ee7c2))
* improve input placeholder contrast in both themes ([#193](https://github.com/userfypp/plan-measure/issues/193)) ([294ec89](https://github.com/userfypp/plan-measure/commit/294ec89123f30a391d2ae000d0aa1df075f90fc6))
* normalize CSV download filenames ([#194](https://github.com/userfypp/plan-measure/issues/194)) ([9330117](https://github.com/userfypp/plan-measure/commit/93301171f2c5505b27a5b1d01fa81702f97190e3))
* preserve measurement history for unchanged edits ([#189](https://github.com/userfypp/plan-measure/issues/189)) ([4560dda](https://github.com/userfypp/plan-measure/commit/4560ddaf14d0706a5aabfdf62ba852af1e5cbbec))
* prevent repeated vertices in polygon drafts ([#190](https://github.com/userfypp/plan-measure/issues/190)) ([f8c1e23](https://github.com/userfypp/plan-measure/commit/f8c1e23387539d9bebec13d4aa06a721019c3152))

## [2.7.1](https://github.com/userfypp/plan-measure/compare/v2.7.0...v2.7.1) (2026-10-04)


### Fixed

* **calibration:** reject diagonal X/Y reference authoring ([#177](https://github.com/userfypp/plan-measure/issues/177)) ([e67187a](https://github.com/userfypp/plan-measure/commit/e67187a89c63249cba6d44a5751b08ef01f953a0))
* reopen terminated IndexedDB connections ([#181](https://github.com/userfypp/plan-measure/issues/181)) ([185f735](https://github.com/userfypp/plan-measure/commit/185f7351a9e78b18d9e2e4870da03dd7efff9dd5))
* restore autosave recovery and improve error notifications ([#182](https://github.com/userfypp/plan-measure/issues/182)) ([9f8450d](https://github.com/userfypp/plan-measure/commit/9f8450df290b83507e231989c0167a4870b746a9))
* resume autosave after redoing historical repairs ([#180](https://github.com/userfypp/plan-measure/issues/180)) ([5580822](https://github.com/userfypp/plan-measure/commit/5580822ba65c557c57e791eddfb1fdc4d36992a3))


### Improved

* accelerate large polygon validation ([#178](https://github.com/userfypp/plan-measure/issues/178)) ([f4f324e](https://github.com/userfypp/plan-measure/commit/f4f324e419875786d9fcb29d66edc84d7c20bdec))

## [2.7.0](https://github.com/userfypp/plan-measure/compare/v2.6.0...v2.7.0) (2026-10-03)


### Added

* add feedback, feature request, and bug report menu ([#169](https://github.com/userfypp/plan-measure/issues/169)) ([b286263](https://github.com/userfypp/plan-measure/commit/b286263e750993d7ffe7c3550f29dbe2342a8531))
* add reusable classification templates ([#172](https://github.com/userfypp/plan-measure/issues/172)) ([cf461c2](https://github.com/userfypp/plan-measure/commit/cf461c2d389559960153411497fb3dedd39441fd))
* add XLSX, ODS, and JSON exports ([#170](https://github.com/userfypp/plan-measure/issues/170)) ([80ed46f](https://github.com/userfypp/plan-measure/commit/80ed46f8e4a9184b499c0f74665db453c7e4e71d))
* allow deleting classification dimensions and values ([#174](https://github.com/userfypp/plan-measure/issues/174)) ([9e66652](https://github.com/userfypp/plan-measure/commit/9e6665278b30370a5a92bdf11cb84d21e08d4aae))
* **measurements:** add multi-selection and group editing ([#175](https://github.com/userfypp/plan-measure/issues/175)) ([e3ddf84](https://github.com/userfypp/plan-measure/commit/e3ddf84742b6fa96a6da731970d55276820344a6))


### Fixed

* enable application shortcuts outside viewer focus ([#163](https://github.com/userfypp/plan-measure/issues/163)) ([da307a2](https://github.com/userfypp/plan-measure/commit/da307a28dcc0717ae6703990aec86b66741b6000))
* keep Safari viewer cursors visible during shortcuts and panning ([#161](https://github.com/userfypp/plan-measure/issues/161)) ([b1d3c94](https://github.com/userfypp/plan-measure/commit/b1d3c94b2ef6c4f68b49d8505427e42b9788ee25))


### Documentation

* improve documentation and update README screenchot ([#168](https://github.com/userfypp/plan-measure/issues/168)) ([6d2ae6c](https://github.com/userfypp/plan-measure/commit/6d2ae6cad9943758e8beb31ff9b4968207822550))

## [2.6.0](https://github.com/userfypp/plan-measure/compare/v2.5.1...v2.6.0) (2026-09-27)


### Added

* add project import and export ([#154](https://github.com/userfypp/plan-measure/issues/154)) ([98dd07e](https://github.com/userfypp/plan-measure/commit/98dd07ee1d8e3d93ed1b3184af765954156525a4))
* add undo and redo history ([#151](https://github.com/userfypp/plan-measure/issues/151)) ([f237291](https://github.com/userfypp/plan-measure/commit/f237291296c74c9b936b98782c75e4c2c15da6c8))
* export measurements as annotated PDF ([#156](https://github.com/userfypp/plan-measure/issues/156)) ([2ee6981](https://github.com/userfypp/plan-measure/commit/2ee69812c12e675e5ff6dbe71f94f9437fd59219))
* support multiple saved projects ([#153](https://github.com/userfypp/plan-measure/issues/153)) ([c78b722](https://github.com/userfypp/plan-measure/commit/c78b722fe07be2275d00224cd788aa49fa12e33a))


### Fixed

* synchronize project refresh after activation ([#155](https://github.com/userfypp/plan-measure/issues/155)) ([7fee295](https://github.com/userfypp/plan-measure/commit/7fee2955a97ef0b164588e14e653d3cb7b019848))

## [2.5.1](https://github.com/userfypp/plan-measure/compare/v2.5.0...v2.5.1) (2026-09-26)


### Fixed

* align calibration previews and fit references to page bounds ([#149](https://github.com/userfypp/plan-measure/issues/149)) ([85c5e34](https://github.com/userfypp/plan-measure/commit/85c5e341395181670e16f18a39f49b1b147c1e9c))
* hide stale PDF page after load failure ([#146](https://github.com/userfypp/plan-measure/issues/146)) ([6a119d2](https://github.com/userfypp/plan-measure/commit/6a119d2c6a301d5700432a0cd5ca9d402d022799))
* preserve measurement workflows across page changes and touch ([#148](https://github.com/userfypp/plan-measure/issues/148)) ([863e591](https://github.com/userfypp/plan-measure/commit/863e59145ebfb087bc0d4e49302c274b598a0a8d))
* prevent mobile layout overflow ([#145](https://github.com/userfypp/plan-measure/issues/145)) ([3a3d115](https://github.com/userfypp/plan-measure/commit/3a3d1158e0bf1e082a92bdddcaf83b49bd75b305))
* unify keyboard focus navigation across browsers ([#143](https://github.com/userfypp/plan-measure/issues/143)) ([4edf61a](https://github.com/userfypp/plan-measure/commit/4edf61a7da9496fada8b8bcd0096fa3f1057fcd5))


### Improved

* reuse oversized PDF rasters ([#147](https://github.com/userfypp/plan-measure/issues/147)) ([8e5c6a9](https://github.com/userfypp/plan-measure/commit/8e5c6a9b7ef089a8f13079eec8a106d6308ea60c))

## [2.5.0](https://github.com/userfypp/plan-measure/compare/v2.4.0...v2.5.0) (2026-09-24)


### Added

* add measurement search and filters ([#139](https://github.com/userfypp/plan-measure/issues/139)) ([70007ce](https://github.com/userfypp/plan-measure/commit/70007ce83aee9d79af6d738110c74e53a5936313))
* add measurement totals and takeoff summaries ([#132](https://github.com/userfypp/plan-measure/issues/132)) ([01aaf58](https://github.com/userfypp/plan-measure/commit/01aaf587da421e96b8bff221d0afbc05e1ed8a3b))
* add notes to measurements ([#135](https://github.com/userfypp/plan-measure/issues/135)) ([6b2cb0e](https://github.com/userfypp/plan-measure/commit/6b2cb0e0faada7b8d461cb96b47844650f55c2ad))
* compact filtering and grouping controls ([#140](https://github.com/userfypp/plan-measure/issues/140)) ([650c708](https://github.com/userfypp/plan-measure/commit/650c70898db6a53a7663cfb1104cb4253f97c222))
* copy scales across PDF pages ([#134](https://github.com/userfypp/plan-measure/issues/134)) ([627b459](https://github.com/userfypp/plan-measure/commit/627b4599e0b3222d9bf6f469840122caed0b27fe))
* group measurements by multiple dimensions ([#137](https://github.com/userfypp/plan-measure/issues/137)) ([49dbfd0](https://github.com/userfypp/plan-measure/commit/49dbfd0281bc49768b20b3a4829d40eef8960a93))


### Fixed

* center settings icon and align app bar spacing ([#141](https://github.com/userfypp/plan-measure/issues/141)) ([7e57952](https://github.com/userfypp/plan-measure/commit/7e57952a4445f841ad6e2502eb070f466bcc6d4c))
* improve the visual hierarchy of classifications and grouped measurements ([#142](https://github.com/userfypp/plan-measure/issues/142)) ([59eb595](https://github.com/userfypp/plan-measure/commit/59eb5952cdc096b2a6be6d1ae31693967885bd68))
* polish measurement details, grouped visibility, and classifications ([#136](https://github.com/userfypp/plan-measure/issues/136)) ([065aacf](https://github.com/userfypp/plan-measure/commit/065aacfe018618f6f0e1d7278603399739b4a09a))


### Improved

* improve drawing, navigation, and measurement responsiveness ([#138](https://github.com/userfypp/plan-measure/issues/138)) ([61a3dc7](https://github.com/userfypp/plan-measure/commit/61a3dc726754f43a9dfaa900e17a9a8fdf0a743a))

## [2.4.0](https://github.com/userfypp/plan-measure/compare/v2.3.0...v2.4.0) (2026-09-21)


### Added

* add classification assignments CSV export ([#116](https://github.com/userfypp/plan-measure/issues/116)) ([f64a346](https://github.com/userfypp/plan-measure/commit/f64a346b8db3ccd28cabd3f7680aaa7469e5110c))
* add custom page labels ([#123](https://github.com/userfypp/plan-measure/issues/123)) ([d7670c5](https://github.com/userfypp/plan-measure/commit/d7670c5d04aa224fa2a9232cbc2cd699154ca4c7))

## [2.3.0] - 2026-09-19

### Added

- Decimal inches (`in`) as a measurement and display unit.
- Decimal feet (`ft`) as a measurement and display unit.
- Structured feet-and-inches input for calibration distances.
- Acres (`ac`) for polygon area display.
- Custom Uniform scale ratios using `1:n`.
- Custom X/Y scale ratios.
- `Set ratio` for existing scales.

### Improved

- Calibration workflow for metric and imperial input.
- Scales workspace and scale details.
- Scale ratio display and precision.
- Standard scale presets now use the same ratio-calibration path as custom ratios.

### Fixed

- `Set ratio` now asks for confirmation before recalculating measurements when the scale is already in use.
