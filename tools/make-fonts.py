"""Makes fonts/FRSans-Regular.ttf and FRSans-Bold.ttf, the Chinese font an exported PDF carries.

  python3 -m venv v && v/bin/pip install fonttools
  curl -L -o vf.ttf 'https://github.com/google/fonts/raw/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf'
  v/bin/python tools/make-fonts.py vf.ttf

Noto Sans SC (OFL, fonts/OFL-NotoSansSC.txt) at two weights, cut down to Latin, Greek, punctuation, signs and
the 6763 characters of GB2312: 2.2 MB each instead of 17. Two things are needed by fontkit, which cuts
the font down again to what one PDF uses: TrueType outlines (from the OTF files half the characters
came out blank), and every glyph padded to four bytes (without it a small cut of the font loses glyphs).
"""
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

RANGES = [(0x20, 0x250), (0x370, 0x400), (0x2000, 0x2300), (0x2460, 0x2500), (0x25A0, 0x2600), (0x3000, 0x3040), (0xFF00, 0xFFF0)]
chars = {code for first, end in RANGES for code in range(first, end)}
for high in range(0xA1, 0xF8):
    for low in range(0xA1, 0xFF):
        try:
            chars.add(ord(bytes([high, low]).decode('gb2312')))
        except UnicodeDecodeError:
            pass

for weight, name in ((400, 'Regular'), (700, 'Bold')):
    font = instancer.instantiateVariableFont(TTFont(sys.argv[1]), {'wght': weight})
    options = subset.Options(layout_features=[], hinting=False, name_IDs=['*'], notdef_outline=True)
    cut = subset.Subsetter(options)
    cut.populate(unicodes=chars)
    cut.subset(font)
    # Two names, or a viewer takes one weight for the other.
    for record in font['name'].names:
        if record.nameID in (1, 4, 16):
            record.string = f'FR Sans {name}'
        elif record.nameID == 6:
            record.string = f'FRSans{name}'
        elif record.nameID == 3:
            record.string = f'FR Sans {name} 1'
    font['glyf'].padding = 4
    font.save(Path(__file__).resolve().parent.parent / f'fonts/FRSans-{name}.ttf')
