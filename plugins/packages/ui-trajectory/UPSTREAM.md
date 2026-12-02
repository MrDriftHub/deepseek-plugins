# Upstream baseline

This package contains code copied from DeepSeek Harness under its MIT license. The complete `Copyright (c) 2026 DeepSeek` notice is retained in `LICENSE`. The package and navigation artwork are original to this extension; licenses for bundled third-party runtime code are emitted to `lib/THIRD_PARTY_NOTICES.txt`.

The checkout baseline is `fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159` (`0.2.2-rc.1`), copied on 2026-11-10. The table below records SHA-256 of the actual workspace input bytes, including any existing uncommitted primitive artwork changes. A commit id alone does not describe those inputs. These copied inputs are new extension files; this task does not claim authorship of earlier official-workspace edits.

## Local changes

- The complete official `ui-trajectory/src` is retained. The Client assembly registers a standalone main page and sidebar entry instead of `conversation.view`; read-only Session references track actual local `mainView` selection. Host tool-result retention and stream semantics stay intact.
- Trajectory controls import a package-owned subset of `ui-primitives`. The subset preserves the upstream Markdown, syntax highlighting, JSON, code and tooltip implementations. Its document input listeners are installed and disposed by the plugin effect. Build-time CSS scoping and bundled third-party resources keep the package independent of private Client runtime imports.
- `TrajectoryView` has its conversation composer overlay marker replaced. The independent page supplies `--dsh-composer-height: 0px`, keeping the original ledger's clearance calculation without reserving a nonexistent composer.
- The maintained Host and Client Remote descriptors in `src/typert.*.js` identify the `dsh-plugin-ui-trajectory` package and its exported types. `toolResults/watch` uses strict streaming codecs and the `sessionToolResults` service. `src/remote.d.ts` declares the local Client namespace.
- Upstream domain/component regression tests are copied. The upstream view test's timeline and ledger-state cases are retained in `tests/view-state.client.spec.tsx`; the old conversation-tab integration cases are replaced by tests of the independent page and real Web Client composition.
- `toolResults/availability` gives the native access snapshot a dedicated action for the More entry and main page. Enterprise grants come from the platform access policy. Stock profiles use the native owner grant. `toolResults/watch` declares the `session` resource and checks live access before publication. The page still uses the native `session/events` and `session/follow` access hooks and releases its reference when access changes.

## Updating this copy

Compare a future official release against the exact inputs below, merge official fixes into this package, then reapply the small assembly, reference-lifecycle and composer adaptations. Do not overwrite a future official package with this fork. Recheck event-definition kinds/targets, generated Remote descriptors, `SessionReference` ownership, access endpoints, slot scopes and image Factory integration before updating `engines.dsh` and the version file.

Run the package build, Host/Client type checks, complete focused regression suite and distribution checks; then verify the built package in the intended Web/Desktop profile. Keep official `ui-trajectory` disabled only while this replacement bundle is enabled. No active profile is modified by development or testing.

## Actual copied inputs

| Source | SHA-256 of copied input |
| --- | --- |
| `harness/packages/client/ui-primitives/src/clipboard.ts` | `f3c5ff3d5ac550adda2366e245d33cf4d91d219bfb8692ef1943866d83748a0f` |
| `harness/packages/client/ui-primitives/src/code-file-icon-artwork.ts` | `1d4c6e8d77f46213258f6bf91acbaa4606cbbe09dff9b3fdc7404a90d5208515` |
| `harness/packages/client/ui-primitives/src/code-file-types.ts` | `d0a34f3ba4affb69335e319ff928824d3427808caaadcec1e9fc1d4b548d42a2` |
| `harness/packages/client/ui-primitives/src/CodeCard.module.css` | `3178630168a17cc15a0628b0d94a1f6a7e1c3ebf41d1c89a52e23dcaac5247aa` |
| `harness/packages/client/ui-primitives/src/CodeFileIcon.tsx` | `882db02f0af7a6624006166c781cb03119e96febe445278941732a1320ecbbdf` |
| `harness/packages/client/ui-primitives/src/CodeToolbar.tsx` | `6bd7e7c39628894a4b92e1e8e58fbc96c8df411a5ffb14edf152d2a8f5df4b21` |
| `harness/packages/client/ui-primitives/src/DraggableImage.tsx` | `254bb2e94b37dc88383ac7291a4306a499fd82ab3f5f0570010d6ec94f01848c` |
| `harness/packages/client/ui-primitives/src/file-drag-actions.ts` | `3be444886c2ec13b4f59f1884af814955a2d499e937c0fb51a69e14276fe0313` |
| `harness/packages/client/ui-primitives/src/file-size.ts` | `e79997913c1fd49602b56decab19e740edec869abe5c5d69d8b68e7b041aaa4d` |
| `harness/packages/client/ui-primitives/src/FileTypeIcon.module.css` | `bc5756f2834772d4c7cc661d15417aafe0af8d00c959cdfe2dcde19bebcf62fe` |
| `harness/packages/client/ui-primitives/src/FileTypeIcon.tsx` | `4cf95fa56eb3bfa20d899672573a999acca6d63f03decd56bf46469422308252` |
| `harness/packages/client/ui-primitives/src/focus.ts` | `08d0098694d096c44d7d3027a5dd8af50384c8d1d637f16a7cac6b1bab38c344` |
| `harness/packages/client/ui-primitives/src/HoverCard.module.css` | `e5dc1c4235065942925aecd48b36c29c8f4df79ec571345b95fdd7f2fef82c02` |
| `harness/packages/client/ui-primitives/src/HoverCard.tsx` | `7d0d8071c3b31e1e96a2995b9cdc5a4161434517a53d83724250a6ef37122a73` |
| `harness/packages/client/ui-primitives/src/HoverCardGroup.tsx` | `1cd6af11660afddb51c216bdbf6eeb001d4619ec0f98058bcf0f8904e26684aa` |
| `harness/packages/client/ui-primitives/src/icons/artwork.ts` | `ddd6bd04b12a695c5912d5d684842a4ee400fbebdafe0c097bd94a9c8c510fa9` |
| `harness/packages/client/ui-primitives/src/icons/index.tsx` | `dbb41e8331c6b1aa9919ac12f5783300fb736f6d79c58542f6625dbb688e8143` |
| `harness/packages/client/ui-primitives/src/icons/props.ts` | `edaf6e6c5fd556d99e3e6fa2d6f633884e7b72f16e4a8963765b1ed1882a15f3` |
| `harness/packages/client/ui-primitives/src/icons/shared-artwork.tsx` | `6bca0d4cbc45e3c99fb5566c8d03a206665115134585493f1f1713eac226ac09` |
| `harness/packages/client/ui-primitives/src/image-drag.ts` | `8a2b868cf67315cdddda2b9c7fcc849d7306992e74a06ceb355c2f494564478c` |
| `harness/packages/client/ui-primitives/src/ImageLightbox.module.css` | `cc2b6346c0a6443fbe94c274c129ccbf8cd8ca4dd0dac672cf64402fd22e25eb` |
| `harness/packages/client/ui-primitives/src/ImageLightbox.tsx` | `b0725c21666ea8f9b1fde2d62267b831b85c720f336a4115e8cf7e78349d470f` |
| `harness/packages/client/ui-primitives/src/ImagePreview.module.css` | `0830f46ff6efe022b33fc0145417ee9e30a893b056cb434baa1eb14f3cc2ebc7` |
| `harness/packages/client/ui-primitives/src/ImagePreview.tsx` | `ac0503f4e7e5a56d3d88d8006b70db381b5bbcd76b2719a51a5cabe495f2b70e` |
| `harness/packages/client/ui-primitives/src/input-modality.ts` | `91268be3f5ddb7b9a1defb13628d96082477e8771cdaa5df37d6d8b16bbbf2ba` |
| `harness/packages/client/ui-primitives/src/JsonTree.module.css` | `e86389b13651dab7aacf883dfb02bd167fe6e189c8aa5e8682d4004de9501e14` |
| `harness/packages/client/ui-primitives/src/JsonTree.tsx` | `aa242b6d47270dbef114f671a03d80da603e65c81e2b7126c34696a03db2be10` |
| `harness/packages/client/ui-primitives/src/keyboard-composition.ts` | `be1684e7f3b8306da3cb991f1a5e393065d74107892b78a1002cdf2624f23f6c` |
| `harness/packages/client/ui-primitives/src/LinkIcon.tsx` | `243b360d7a74b6470bbce6034a3518214bb840a305b0e731bd0600409ddbc3eb` |
| `harness/packages/client/ui-primitives/src/markdown/cjkFriendlyStrong.ts` | `bc4adf3183f7d0feea17e3a176e7c4b1db5bdddc29e7fc87261f627ff8a39b53` |
| `harness/packages/client/ui-primitives/src/markdown/CodeBlock.module.css` | `2c02318e7f43d24c1acd0400221b63e9ba85b6bffc004ed9b212e994f2535677` |
| `harness/packages/client/ui-primitives/src/markdown/CodeBlock.tsx` | `1135af884608fa657213012b566a9ee6b53b97b7c384c748ae73826fb0c89d22` |
| `harness/packages/client/ui-primitives/src/markdown/copy-tex.ts` | `37176056a9ba00db5d5e1681dbb0022af9ddbd8ebaaab7d8bf7cf976ff34023b` |
| `harness/packages/client/ui-primitives/src/markdown/file-link.ts` | `2d832527c7491de412bdbfaeb042442a68759f5c90dd6599f78efedca23a39a1` |
| `harness/packages/client/ui-primitives/src/markdown/highlight.ts` | `8f641cddd716d1d96908784514e8e557a882d8547a2f2a60f6bb8e19855709b0` |
| `harness/packages/client/ui-primitives/src/markdown/incremental.ts` | `eaa266bb77dfb646738d0fdd79be4f1c4bc5490f7bf3f4127f9ffb72ef741ff8` |
| `harness/packages/client/ui-primitives/src/markdown/katex.tsx` | `8227e04d29333d2568021ed012143237b457852bce25d82cf394d72b941e74a5` |
| `harness/packages/client/ui-primitives/src/markdown/local-image-syntax.ts` | `b5d99bb0ecfad38be19d37f51aa67e1a906b5e59040970e958afa76f4c4772cc` |
| `harness/packages/client/ui-primitives/src/markdown/MarkdownDelegate.tsx` | `087eedd36a7851e6f270f1fe0123047703d1f2b9acad6ed7ab46a8bb4ee481e0` |
| `harness/packages/client/ui-primitives/src/markdown/MarkdownText.module.css` | `4c0680b3966e71b4ee7df38bc9c93efda240c05d2ea4c0174252e25f41488f24` |
| `harness/packages/client/ui-primitives/src/markdown/MarkdownText.tsx` | `3ccc7c40185c816794c78cd228fbb09331e80ca56e9c439913c9b3eb6053353f` |
| `harness/packages/client/ui-primitives/src/markdown/mathCompatibility.ts` | `5f8cec86fd613fd2f67510e22b0a9d661f4173b3d49fb13fef71b25f4abb652b` |
| `harness/packages/client/ui-primitives/src/markdown/parse.ts` | `b7135566b9054d12e77cdbd1ad20d39b0223466e239d4db0beaaf57482635555` |
| `harness/packages/client/ui-primitives/src/markdown/plain-text.ts` | `98a63f70ea7d227712915c56de7e9f12fada855d03c2041fcabf9fdcdaf9f878` |
| `harness/packages/client/ui-primitives/src/markdown/render.tsx` | `6683c9d1505b096b11cd7a73d538adb76588d3a4eb2ddd90b9503114e17d5773` |
| `harness/packages/client/ui-primitives/src/markdown/useViewportHighlighting.ts` | `29fb78ac857415989b70bf0cf73a8eef3b25843df227441838be2e08ba1f8d36` |
| `harness/packages/client/ui-primitives/src/markdown/windows-path-destinations.ts` | `28557fbc4ebcdf87f4ffaf3ddfcdd4439c941d299729daf154d34b8880069032` |
| `harness/packages/client/ui-primitives/src/menu-submenu-position.ts` | `d4dca858f8eba2f2a9ac1bc9ec6def2c865695d34465347defbbac57e73990b0` |
| `harness/packages/client/ui-primitives/src/Menu.module.css` | `ac03c6b4777b1b86e0e2ae09591fd2fe3c0da5718c493b458f67cbc7990b7649` |
| `harness/packages/client/ui-primitives/src/Menu.tsx` | `f1f345c8c69b6ff89334a0054fe234ea36aaa1c0f3839d7f58357570a07c8d94` |
| `harness/packages/client/ui-primitives/src/MenuRow.tsx` | `2c6775cdc035efe81367eec9c843275bbf88e0be57631203583f891f12793168` |
| `harness/packages/client/ui-primitives/src/MenuSurface.module.css` | `9ec1f4b089ac40163475245661d27cc118a73238d3ce5e5fb5dbc4475a6f7589` |
| `harness/packages/client/ui-primitives/src/MenuSurface.tsx` | `5dbac6561f62440d168a94895ef7a4ed172e29d3ed1d3766bc358d718d5b3a3b` |
| `harness/packages/client/ui-primitives/src/overlay-top-margin.ts` | `94c769ceb7337056030da13a24a5031c2abee62f7ebde993924e5a1181e67599` |
| `harness/packages/client/ui-primitives/src/pointer-grace.ts` | `cba1529e052cf3ea09fd3851990219e2b80d61fa4b3d35da490f28ba9f9965c6` |
| `harness/packages/client/ui-primitives/src/ShortcutKeys.module.css` | `ffa9624099dafb8dfe3e76c57fe26a523cb7943fa5bedd31d3c67e16e3351139` |
| `harness/packages/client/ui-primitives/src/ShortcutKeys.tsx` | `9a79d439af8196f373bb064470ab2c8d38ca5746257a806fd798389929a8f751` |
| `harness/packages/client/ui-primitives/src/SiteGlyph.tsx` | `cd5a4fc8644be21fbeca2e9c1359592a412c3920d926a4fa1f0740c68a317158` |
| `harness/packages/client/ui-primitives/src/StateDot.module.css` | `ad4603fd7a499dcc3b672dc87663f6c73302a8cedaf4a9859db0abdb9144bee8` |
| `harness/packages/client/ui-primitives/src/StateDot.tsx` | `1e6965a29523ee47df115c5a5f9c13b55a3954451c1bd211ba57f7d87ed6bdf9` |
| `harness/packages/client/ui-primitives/src/SubmenuPanel.tsx` | `a464eae9a399df43c37f2983e3f45513508aa6afdd93ae9597bb308724b38d97` |
| `harness/packages/client/ui-primitives/src/tooltip-placement.ts` | `1bf4e3c58875d3fe653bef762ce5e4dea80825805da7f24cbddd7c691c77b8e5` |
| `harness/packages/client/ui-primitives/src/Tooltip.module.css` | `531b7d7e4e17a73978c43b492308519944894e635d247ed404f2b910a93774c9` |
| `harness/packages/client/ui-primitives/src/Tooltip.tsx` | `c2f931a12e7bf7ae2d5d0adbd6296ace2e4605e5415978a4e503fe8e63e41c7c` |
| `harness/packages/client/ui-primitives/src/useDismissOnOutsidePointer.ts` | `c7e05b448eeade540b7c6623a5c60401a63d09589bb27a573760ae5defbb4644` |
| `harness/packages/client/ui-primitives/src/useMenuSubmenu.ts` | `fe95da7625e73191de1a852527363a60032be6fa05d9ec7192c1a3a969ce4f6e` |
| `harness/packages/client/ui-primitives/src/useModalLayer.ts` | `2988fe5b7b928c0152e563c560d7e6a83e40d3a38b734facb3a47a134ffa640c` |
| `harness/packages/client/ui-trajectory/lib/typert.host.js` | `8f0761247504e1de1b48a3c16a55f6b55e7fa92ed2ee3f2da56b43b0ec466e7f` |
| `harness/packages/client/ui-trajectory/lib/typert.remote-client.js` | `be32250d04493bc79cc3e2396e0b511637ebb53b76da560967ecec4aa1c4eaa8` |
| `harness/packages/client/ui-trajectory/src/client/code-program.ts` | `312bb5cb761266a1c0dbda3774db40b2855ab1dbd1a4a273e75572e14aca85a1` |
| `harness/packages/client/ui-trajectory/src/client/copy-codes.ts` | `58852ce7e6f76cdb0384a134e2d78b459b161c30aa47c83f800c5ee18ee3f540` |
| `harness/packages/client/ui-trajectory/src/client/duration-store.ts` | `56619cf33f5c6f66f7c1cf16beafff53c14a91f93133b88598962821bd33b633` |
| `harness/packages/client/ui-trajectory/src/client/index.ts` | `1835d689464f30fc45f05c89ef620b3b7709c09a2ab2c5ec13e5b8b65c242ff1` |
| `harness/packages/client/ui-trajectory/src/client/layout.ts` | `59712c5a03f40498d84beb60a8f272a4d087c8094539809c146ad2491e8d9c3e` |
| `harness/packages/client/ui-trajectory/src/client/locales.ts` | `d7306c7bff8ef7c926537ff64263f201283a6d1429a70774759bc0ac87de878a` |
| `harness/packages/client/ui-trajectory/src/client/string-wrapping-store.ts` | `c6ddfbe0ee10a4b10d5a275d9f3ebd9de89eefa5909df517146af54f2602dec6` |
| `harness/packages/client/ui-trajectory/src/client/timeline.ts` | `ed2ebfd8b4233022115d9757d50d3af6cf399690ccc4fcf36f9f3edcf8e7b173` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-assistant-definition.ts` | `aaf935e0a998376c9b139d379711e51564140bad26eb7d1d243ad0131c251556` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-compaction-definition.ts` | `587a4ac3db4f56ddf4cac2f3a752ac03733dd9c1626d7814d4db4cb766403fe6` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-contract.ts` | `fb80cadc0f359e74903d8d3d27012140944c695b353a573db5b06e911dda82ff` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-definition-common.ts` | `dbf896d0856f4f658cffc28dca615ebbce009e95ac0cbbcb526bb7913f27400f` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-event-projection.ts` | `d38fa4fd56ae078c4d13fdde5f12ddb3ae93e717cd8da039f4f76f3f890ffa69` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-message-definitions.ts` | `1a4eeb432d55820c36c50975ee37b052d2148818705941a9315a2ac0a5b78ea6` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-preview.ts` | `e367a2fff648bb4383df672f3606d0b85bfd5f69efeee80541ead791785c0342` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-record.ts` | `99be6143d7c18725a3d699c343beaeba7b4e06d7d8b468a2ebf91ceeddbeb1af` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-request-header-definition.ts` | `9b8032aa9d407411026937db2dab709f76b312a3ce33dc553fec663041bca220` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-search-index.ts` | `081fdf9092da9fe24e23b255262f3bd0f0e020aa9f377e318722f956b6cd371a` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-snapshot-builder.ts` | `8ce1db4f34542be76c1e78b0fb95705ecef14b2a5105173eb332a94fd0a056c6` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-tool-definition.ts` | `d33cac586ff99db19d5783ab05ebebeaa4289b7fe2db547bbb60300d46508a8c` |
| `harness/packages/client/ui-trajectory/src/client/trajectory-virtual-rows.ts` | `40177483d5b37c28941df1f75a715a7fbe793bc12ecea518ec8642ce36811309` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryCell.module.css` | `aa45ae24a5fc0584b42545070eb89c333cf1c64b6ec270a3dbbeef9c6de72da5` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryCell.tsx` | `ddf5dc0d74ab81e04e926bbf87a616644a760395a91b2b2f5385599314641b30` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryGroupHeader.module.css` | `b08362f0a3525131a9764d523c4b6bac5d9a9ee0a3b8aeec4c70253c5cb764e8` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryGroupHeader.tsx` | `f4a55129feeabd875e4631436395fd2d44f1ab39cf5e39376546c1c3e4e9fee4` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryTable.module.css` | `689c510b79c79467baaec10ccb03b48648dfa7e1361e52862239eab919d9080a` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryTable.tsx` | `7a35f595a2ea61b6d7186f9d2b5039162940e9a9037d59cb56f763b52a96aa7f` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryTimeline.module.css` | `47f9980daf23022d52541f6627bc8b4caf8e3d90bb7ab1d1b4e20bdd8f25afa8` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryTimeline.tsx` | `c062d06535a38498051346095bb713a292f45085e7de817a9400a92292c4eedc` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryToolbar.module.css` | `5b2b1c910973b98ebf6b7fcd15804b16c4147f7d38135d4783bfbe5c839e892b` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryToolbar.tsx` | `d8fd727b78d72a84eb443b1bba592b0e6ae62d26bfeef6ca7dd0cee62a04e45d` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryTurn.module.css` | `77877a5afcf4cf2f33e680ad495c1713c6f798d21e44aa7cb53a1e7e987bd21a` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryTurn.tsx` | `f9250599869b4787a15bd99b6ad321a695998d03db8279dfec045ba89db54823` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryTurnHeader.module.css` | `e9740dcd1b98cfd92b68bfe3d2f1f968623542b7e0ce2c6697be0b3c79180fc5` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryTurnHeader.tsx` | `11324bd5f472b3467c05e6c933ca1939d822a0ecd9008cff33cfb6be8a159ffd` |
| `harness/packages/client/ui-trajectory/src/client/TrajectoryView.tsx` | `28c5101420fb52243c779f6e4db6194af337d89deeb914006ce7038322b8ff5d` |
| `harness/packages/client/ui-trajectory/src/client/views.module.css` | `8249778ad95f43a5f073d5cdd09eb65ee302b7e2dda00aaed51a597fb3a536c3` |
| `harness/packages/client/ui-trajectory/src/client/watch-tool-result.ts` | `602e834f9d622e609a5c642548f481222a93737817c09fde6a66f79586590124` |
| `harness/packages/client/ui-trajectory/src/css-modules.d.ts` | `e28410d74a0d763364c04fa690c2ca2202ad3019c74f8f5205e8dc6cba69c02f` |
| `harness/packages/client/ui-trajectory/src/index.ts` | `fd0d50bddb2669777956e2fedaeb4726a2ac5206f224989fd147bd44fe7ecf02` |
| `harness/packages/client/ui-trajectory/src/types.ts` | `aaee010ac5bd36b61b46fb37ac3a9e02a2328e6af3071b150ca0b9047230ec22` |
| `harness/packages/client/ui-trajectory/tests/views.client.spec.tsx` | `4d19cd56db9cb7972ee297d27c711fb36f546aabee333714a698b32c33e81d33` |
