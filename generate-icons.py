#!/usr/bin/env python3
"""Verify the approved PullUp! PNG assets; never overwrite them with the retired cat."""
import struct
from pathlib import Path
ROOT = Path(__file__).resolve().parent
for size, name in [(180, 'apple-touch-icon.png'), (192, 'icon-192.png'), (512, 'icon-512.png')]:
    p = ROOT / name
    data = p.read_bytes()
    if data[:8] != b'\x89PNG\r\n\x1a\n' or data[12:16] != b'IHDR' or struct.unpack('>II', data[16:24]) != (size, size):
        raise SystemExit(f'Invalid approved icon: {name}')
    print(f'{name} {size}px (approved)')
