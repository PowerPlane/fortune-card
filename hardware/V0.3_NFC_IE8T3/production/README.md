# V0.3_NFC_IE8T3 production files

These are the files this board was ordered with.

| File | What it is |
|---|---|
| `V0.3_NFC_IE8T3-Gerbers.zip` | Gerbers and drill files, 13 files |
| `V0.3_NFC_IE8T3-BOM.csv` | Bill of materials for assembly |
| `V0.3_NFC_IE8T3-CPL.csv` | Component placement list for assembly |

## Order record

- Fab: JLCPCB, PCB plus assembly
- Order: `W2026112811540094`, assembly batch `SMT026112860543_Y60`
- Exported: 2026-11-27 22:45:56 US Eastern, from KiCad 10.0.8 with the Fabrication Toolkit plugin
- Gerber zip SHA-256: `eb05d45856317f5e6c6d5c81a9d33c7e021b545569dcd932930676c1bcc5c31b`
- Checked on 2026-12-20: all 13 files in the zip are byte-identical to the customer files inside JLCPCB's production package for this order.

## History

The Gerber zip committed on 2026-11-25 went into an earlier order, `W2026112612086309` (`SMT026112660673_Y59`), which was cancelled before production. The ordered version differs from it in two layers only, the front solder mask and the front silkscreen, which add the NFC phone icon. The BOM and the placement list did not change between the two orders.
