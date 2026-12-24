#!/usr/bin/env python3
"""Generate loader test samples with trimesh: OBJ (2 objects), GLB (metres), PLY, 3MF, ascii STL. Writes samples/expected.json."""
import trimesh, json, os, numpy as np
O = os.path.join(os.path.dirname(os.path.abspath(__file__)), "samples"); os.makedirs(O, exist_ok=True)
exp = {}
box = trimesh.creation.box(extents=(40, 20, 10))                 # mm
cyl = trimesh.creation.cylinder(radius=8, height=30, sections=48); cyl.apply_translation((0, 0, 25))
sph = trimesh.creation.icosphere(subdivisions=3, radius=12)
def rec(name, meshes, unit=1.0):
    allv = np.vstack([m.vertices for m in meshes]) * unit
    exp[name] = {"tris": int(sum(len(m.faces) for m in meshes)), "min": allv.min(0).tolist(), "max": allv.max(0).tolist()}
# OBJ with two named objects
sc = trimesh.Scene(); sc.add_geometry(box, node_name="box", geom_name="box"); sc.add_geometry(cyl, node_name="cyl", geom_name="cyl")
open(os.path.join(O, "two_objects.obj"), "w").write(trimesh.exchange.obj.export_obj(sc, include_normals=False, include_texture=False))
rec("two_objects.obj", [box, cyl])
# GLB in metres
glbm = sph.copy(); glbm.apply_scale(0.001)
trimesh.Scene([glbm]).export(os.path.join(O, "sphere_m.glb")); rec("sphere_m.glb", [glbm])
# PLY binary
cyl.export(os.path.join(O, "cylinder.ply")); rec("cylinder.ply", [cyl])
# 3MF
try:
    box.export(os.path.join(O, "box.3mf")); rec("box.3mf", [box])
except Exception as e:
    print("3mf export failed:", e)
# ascii STL
open(os.path.join(O, "sphere_ascii.stl"), "w").write(trimesh.exchange.stl.export_stl_ascii(sph)); rec("sphere_ascii.stl", [sph])
json.dump(exp, open(os.path.join(O, "expected.json"), "w"), indent=1)
print(json.dumps(exp, indent=1))
