# Third-party notices

This project is all rights reserved except for the third-party material
listed here (see `LICENSE`, section 2). That material remains under its
own license, reproduced below.

## Mesa / Asahi AGX data and code — MIT License

Copied files: `build/agx/AGX2.xml`, `build/agx/cmdbuf.xml`,
`build/agx/isa-cases.txt`.

Files with parts rewritten in JavaScript from Mesa code:

- `build/agx_isa.js`: the instruction table reader and matcher follow
  `src/asahi/isa/isa.py` and `gen-disasm.py`.
- `build/agx_tex.js`: the places of tiles and mip levels in memory
  (`tileIndex`, `toLevel`) follow `src/asahi/layout/layout.c`.

The generated website (`docs/index.html`) contains `AGX2.xml` and both
JavaScript files.

Copyright 2016 Intel Corporation
Copyright 2016 Broadcom
Copyright 2020 Collabora, Ltd.
Copyright 2025 Valve Corporation
Copyright 2021-2025 Alyssa Rosenzweig
Copyright the Mesa/Asahi contributors

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be included
in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## puff.c DEFLATE decoder port — zlib License

File: `native/FakeDeviceCore/Sources/FakeDeviceCore/Inflate.swift`,
a port of puff.c version 2.3.

Copyright (C) 2002-2013 Mark Adler

This software is provided 'as-is', without any express or implied
warranty. In no event will the authors be held liable for any damages
arising from the use of this software.

Permission is granted to anyone to use this software for any purpose,
including commercial applications, and to alter it and redistribute it
freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not
   claim that you wrote the original software. If you use this software
   in a product, an acknowledgment in the product documentation would be
   appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not
   be misrepresented as being the original software.
3. This notice may not be removed or altered from any source
   distribution.

## LZFSE decoder — BSD 3-Clause License

In `docs/index.html` (`LZFSE_WASM_B64`): Apple's open-source reference
decoder, compiled to WebAssembly. This is the one piece of Apple code in
the repository, and Apple published it under this license.

Copyright (c) 2015-2016, Apple Inc. All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:  

1.  Redistributions of source code must retain the above copyright notice,
    this list of conditions and the following disclaimer.

2.  Redistributions in binary form must reproduce the above copyright notice,
    this list of conditions and the following disclaimer in the documentation
    and/or other materials provided with the distribution.

3.  Neither the name of the copyright holder(s) nor the names of any contributors
    may be used to endorse or promote products derived from this software without
    specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY
EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES
OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT
SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT,
INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED
TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR
BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING
IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY
OF SUCH DAMAGE.

## Rust standard library — MIT License (or Apache 2.0)

In `docs/index.html` (`KRNL_WASM_BYTES`): the compiled emulator core
contains parts of the Rust standard library and its `compiler_builtins`
and `libm` crates. They are offered under the MIT License or the Apache
License 2.0; they are used here under the MIT License.

Copyright (c) The Rust Project Developers (see https://thanks.rust-lang.org)
Copyright (c) 2018 Jorge Aparicio (libm)
Copyright (c) 2005-2020 Rich Felker, et al. (musl libc, from which libm is ported)

Much of the math code in musl, and so in libm, is
Copyright (c) 1993, 2004 Sun Microsystems,
Copyright (c) 2003-2011 David Schultz,
Copyright (c) 2003-2009 Steven G. Kargl,
Copyright (c) 2003-2009 Bruce D. Evans,
Copyright (c) 2008 Stephen L. Moshier or
Copyright (c) 2017-2018 Arm Limited.

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be included
in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Apple software

Apart from the open-source LZFSE decoder above, no Apple software is
included in this repository. The iOS kernelcache, root filesystem,
firmware, device tree and trust cache are read from the IPSW that the
user downloads from Apple, and remain the property of Apple Inc.
