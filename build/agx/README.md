# AGX ISA data (third-party, MIT)

`AGX2.xml`, `cmdbuf.xml`, and `isa-cases.txt` are copied unchanged from Mesa (`src/asahi/isa/AGX2.xml`,
`src/asahi/genxml/`, `src/asahi/isa/test/cases.txt`),
Copyright 2025 Valve Corporation, Copyright 2021-2025 Alyssa Rosenzweig, and the Mesa/Asahi contributors,
SPDX-License-Identifier: MIT. These files are third-party and are NOT covered by this repository's
all-rights-reserved license; see `THIRD-PARTY-NOTICES.md` at the repository root for the full MIT text. They describe the
Apple GPU shader instruction set as reverse-engineered by the Asahi Linux project. `build/agx_isa.js` reads the XML as
data, with a matcher that follows Mesa's `isa.py` (also MIT, see its header); `tools/agx_isa_test.cjs` checks it against the case list (555/555 name and length match).
Mesa documents the G13 (M1) family; the A13 is G12. Treat encodings as unverified for G12 until checked against shaders
the device's own compiler produces.
