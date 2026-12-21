#!/bin/sh
# Turns the FinTS product id into the masked seed for apps/ios/Config/Local.xcconfig
# (FINTS_PRODUCT_SEED). Reads the id from stdin so it stays out of the shell history:
#   op read 'op://bearcave/finanzbear-fints/PRODUCT_ID' | scripts/fints-seed.sh
# Must match the mask in apps/ios/Finanzbear/Features/Konten/FintsView.swift.
exec python3 -I -c '
import sys
mask = b"finanzbear/fints/hkvvb"
pid = sys.stdin.read().strip().encode()
if not pid: sys.exit("no product id on stdin")
print("".join("%02x" % (b ^ mask[i % len(mask)]) for i, b in enumerate(pid)))
'
