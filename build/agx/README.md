# AGX ISA data (third-party, MIT)

`AGX2.xml` and `isa-cases.txt` are copied unchanged from Mesa (`src/asahi/isa/AGX2.xml`, `src/asahi/isa/test/cases.txt`),
Copyright 2025 Valve Corporation and the Mesa/Asahi contributors, SPDX-License-Identifier: MIT. They describe the
Apple GPU shader instruction set as reverse-engineered by the Asahi Linux project. `build/agx_isa.js` reads the XML as
data; `tools/agx_isa_test.cjs` checks it against the case list (555/555 name and length match).
Mesa documents the G13 (M1) family; the A13 is G12. Treat encodings as unverified for G12 until checked against shaders
the device's own compiler produces.
