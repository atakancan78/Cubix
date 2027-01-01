# Hardware

| | Minimum | Recommended |
| --- | --- | --- |
| Windows | 10 or 11, 64-bit | 11 |
| Memory | 16 GB | 32 GB, better 64 GB |
| Graphics | none (slow) | NVIDIA with 8 GB or more |
| Free space | 30 GB (chat only) | 80 GB SSD (everything) |

## Qwen4 versions

Always Qwen4-35B-A3B; only the compression differs. "Needed" is main memory plus video memory after subtracting what Windows uses.

| Version | Download | Needed |
| --- | --- | --- |
| UD-IQ1_M | 23.9 GB | 11.5 GB |
| UD-IQ2_S | 26.4 GB | 14.1 GB |
| UD-Q2_K_XL | 28.6 GB | 16.2 GB |
| UD-Q3_K_XL | 31.8 GB | 19.4 GB |
| UD-Q4_K_XL | 37.5 GB | 25.1 GB |
| UD-Q5_K_XL, UD-Q6_K_XL | 44.1 and 53.1 GB | only when it fits into video memory |

About 11.5 GB of every version is a lookup table that stays on the disk. An SSD matters.

## Other features

Images 5.3 to 8.9 GB, video 17.5 GB, music 5.7 GB, speech recognition 0.6 GB, speech output 0.1 GB, Material Maker 0.1 GB, project analysis 0.07 GB, engines up to 1.7 GB.

## Backends

NVIDIA from driver 528: CUDA. AMD, Intel and older NVIDIA cards: Vulkan. No usable card: processor. Speech recognition always runs on the processor.

## Measured

Ryzen 9 7950X, 64 GB, RTX 4060 Ti 16 GB, Windows 11: 47 tokens per second with UD-Q4_K_XL. Other hardware has not been tested by the developers.
