#!/usr/bin/env python3
"""Optional offline structural check of selected file handoffs in ONE Cloud Build JSON.
Input contains metadata only. No subprocess, file-content inspection of handoffs or cloud calls.
Exit 0 = selected routes structurally valid; 1 = malformed/unproven; 2 = CLI usage.
"""
import argparse
import json
import sys
from pathlib import Path, PurePosixPath


def require(condition, message):
    if not condition:
        raise ValueError(message)


def mapping(value, where):
    require(isinstance(value, dict), f"{where} must be an object")
    return value


def keys(value, expected, where):
    require(set(mapping(value, where)) == set(expected), f"unexpected/missing field in {where}")


def nonempty(value, where):
    require(isinstance(value, str) and value and value.strip() == value, f"invalid {where}")
    return value


def path_of(value, where):
    raw = nonempty(value, where)
    path = PurePosixPath(raw)
    require(raw.startswith("/") and not raw.startswith("//") and raw == str(path)
            and ".." not in path.parts and "\\" not in raw and "\x00" not in raw
            and "$" not in raw, f"{where} must be a resolved canonical absolute Linux path")
    return path


def mounts(values):
    require(isinstance(values, list), "volumes must be an array")
    result = {}
    names = set()
    for value in values:
        item = mapping(value, "volume")
        name = nonempty(item.get("name"), "volume.name")
        directory = path_of(item.get("path"), "volume.path")
        require(directory not in result and name not in names, "duplicate volume name or path")
        require(directory != PurePosixPath("/workspace") and directory != PurePosixPath("/"),
                "cannot prove a route across a remounted system root")
        names.add(name)
        result[directory] = name
    return result


def graph(build):
    item = mapping(build, "build")
    steps = item.get("steps")
    require(isinstance(steps, list) and steps, "supply one unwrapped Build JSON with steps")
    options = mapping(item.get("options", {}), "options")
    global_mounts = mounts(options.get("volumes", []))
    ids, ancestors, layouts = {}, [], []
    for i, value in enumerate(steps):
        step = mapping(value, "step")
        waits = step.get("waitFor", [])
        require(isinstance(waits, list), "step.waitFor must be an array")
        if not waits:
            before = set(range(i))
        elif waits == ["-"]:
            before = set()
        else:
            before = set()
            for label in waits:
                require(isinstance(label, str) and label != "-" and label in ids,
                        "waitFor is ambiguous or names an unknown/nonprior step")
                parent = ids[label]
                before.add(parent)
                before.update(ancestors[parent])
        ancestors.append(before)
        local = mounts(step.get("volumes", []))
        require(not(set(global_mounts) & set(local) or set(global_mounts.values()) & set(local.values())),
                "step and build volumes conflict")
        layouts.append({**global_mounts, **local})
        if "id" in step:
            label = nonempty(step["id"], "step.id")
            require(label != "-" and label not in ids, "duplicate or reserved step ID")
            ids[label] = i
    return ids, ancestors, layouts


def location(endpoint, ids, layouts):
    keys(endpoint, ("step", "path"), "route endpoint")
    label = nonempty(endpoint["step"], "route step ID")
    require(label in ids, f"route step {label} is absent in this build")
    file = path_of(endpoint["path"], "route file")
    index = ids[label]
    directories = {PurePosixPath("/workspace"): ("workspace", ""), **{
        directory: ("volume", name) for directory, name in layouts[index].items()
    }}
    candidates = [p for p in directories if file == p or p in file.parents]
    require(candidates, f"step {label} lacks a recognized shared mount for the declared file")
    folder = max(candidates, key=lambda p: len(p.parts))
    require(file != folder, "route must name a file within the shared volume")
    return index, (directories[folder], file.relative_to(folder))


def validate(build, routes):
    keys(routes, ("routes",), "routes manifest")
    entries = routes["routes"]
    require(isinstance(entries, list) and entries, "at least one explicit route required")
    ids, ancestors, layouts = graph(build)
    count = 0
    for idx, route in enumerate(entries, 1):
        keys(route, ("producer", "consumers"), f"route {idx}")
        producer, original = location(route["producer"], ids, layouts)
        children = route["consumers"]
        require(isinstance(children, list) and children, f"route {idx} must name consumers")
        for end in children:
            consumer, seen = location(end, ids, layouts)
            require(producer in ancestors[consumer], f"route {idx}: {end['step']} may run before producer finishes")
            require(original == seen, f"route {idx}: {end['step']} resolves a different volume or relative file")
            count += 1
    return count


def read_json(filename):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "duplicate JSON key")
            result[key] = value
        return result
    return json.loads(Path(filename).read_text(encoding="utf-8-sig"), object_pairs_hook=unique)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True, help="Effective submitted Build JSON with top-level steps")
    parser.add_argument("--routes", required=True, help="Reviewed list of producer/consumer step IDs and absolute file paths")
    args = parser.parse_args()
    try:
        count = validate(read_json(args.config), read_json(args.routes))
    except (OSError, ValueError) as exc:
        print(f"Handoff preflight refused: {exc}", file=sys.stderr)
        return 1
    print(f"{count} declared handoff(s) structurally valid in this build. File creation, permissions, content and deployment remain unproven.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
