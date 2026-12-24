#!/usr/bin/env python3
"""Synthetic test meshes (binary STL), not related to any real model:
  synthetic_tube_zup.stl : closed tube, outer radius 26 mm, inner radius 22 mm, height 60 mm, axis Z (Z-up), base at z = 0
  synthetic_box.stl      : closed box 40 x 30 x 20 mm (loader sanity)"""
import struct, math, os
O = os.path.join(os.path.dirname(os.path.abspath(__file__)), "samples")
def write_stl(path, tris):
    with open(path, "wb") as f:
        f.write(b"synthetic".ljust(80, b"\0")); f.write(struct.pack("<I", len(tris)))
        for a, b, c in tris:
            u = [b[i] - a[i] for i in range(3)]; v = [c[i] - a[i] for i in range(3)]
            n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]]; l = math.sqrt(sum(x*x for x in n)) or 1
            f.write(struct.pack("<3f", *[x / l for x in n]))
            for p in (a, b, c): f.write(struct.pack("<3f", *p))
            f.write(struct.pack("<H", 0))
N = 96; RO, RI, H = 26.0, 22.0, 60.0
tris = []
def P(r, i, z): a = 2 * math.pi * i / N; return (r * math.cos(a), r * math.sin(a), z)
for i in range(N):
    j = (i + 1) % N
    o0, o1, o2, o3 = P(RO, i, 0), P(RO, j, 0), P(RO, j, H), P(RO, i, H)
    tris += [(o0, o1, o2), (o0, o2, o3)]                      # outer wall, normals outward
    i0, i1, i2, i3 = P(RI, i, 0), P(RI, j, 0), P(RI, j, H), P(RI, i, H)
    tris += [(i0, i2, i1), (i0, i3, i2)]                      # inner wall, normals toward axis
    tris += [(o3, o2, i2), (o3, i2, i3)]                      # top ring
    tris += [(o0, i1, o1), (o0, i0, i1)]                      # bottom ring
write_stl(os.path.join(O, "synthetic_tube_zup.stl"), tris)
x, y, z = 20, 15, 10
V = [(-x,-y,-z),(x,-y,-z),(x,y,-z),(-x,y,-z),(-x,-y,z),(x,-y,z),(x,y,z),(-x,y,z)]
F = [(0,2,1),(0,3,2),(4,5,6),(4,6,7),(0,1,5),(0,5,4),(1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,0,4),(3,4,7)]
write_stl(os.path.join(O, "synthetic_box.stl"), [tuple(V[k] for k in f) for f in F])
print("tube tris", len(tris))
