/* ExtendScript side: runs inside Premiere Pro. */

function ytg_findOrCreateBin(name) {
    var root = app.project.rootItem;
    for (var i = 0; i < root.children.numItems; i++) {
        var c = root.children[i];
        if (c && c.name === name && c.type === ProjectItemType.BIN) return c;
    }
    return root.createBin(name);
}

/** Import a file into the open project, inside `binName`. Returns "OK" or "ERR: ...". */
function ytg_import(filePath, binName) {
    try {
        if (!app.project || !app.project.rootItem) return "ERR: No open project";
        var f = new File(filePath);
        if (!f.exists) return "ERR: File not found: " + filePath;
        var target = binName ? ytg_findOrCreateBin(binName) : app.project.rootItem;
        var ok = app.project.importFiles([f.fsName], true, target, false);
        return ok ? "OK" : "ERR: Premiere refused to import the file";
    } catch (e) {
        return "ERR: " + e.toString();
    }
}

/** Folder of the currently open .prproj, or "" if unsaved / no project. */
function ytg_projectFolder() {
    try {
        if (!app.project || !app.project.path) return "";
        return new File(app.project.path).parent.fsName;
    } catch (e) {
        return "";
    }
}

function ytg_findByPath(bin, fsPath) {
    for (var i = bin.children.numItems - 1; i >= 0; i--) {
        var c = bin.children[i];
        try {
            if (c && c.type !== ProjectItemType.BIN && c.getMediaPath && new File(c.getMediaPath()).fsName === fsPath) return c;
        } catch (e) {}
    }
    return null;
}

/**
 * Import `filePath` into `binName` and, if `place` is true, insert it at the
 * active sequence's playhead (video track 1, or audio track 1 for audio-only files).
 * Returns "OK", "OK: imported, but ..." or "ERR: ...".
 */
function ytg_importAndPlace(filePath, binName, place) {
    var r = ytg_import(filePath, binName);
    if (r !== "OK" || !place) return r;
    try {
        var seq = app.project.activeSequence;
        if (!seq) return "ERR: Imported, but no sequence is open to place it in";
        var bin = binName ? ytg_findOrCreateBin(binName) : app.project.rootItem;
        var item = ytg_findByPath(bin, new File(filePath).fsName);
        if (!item) return "ERR: Imported, but couldn't find the clip to place it";
        var at = seq.getPlayerPosition();
        if (/\.(mp3|wav|m4a|aac)$/i.test(filePath)) seq.audioTracks[0].insertClip(item, at);
        else seq.videoTracks[0].insertClip(item, at);
        return "OK";
    } catch (e) {
        return "ERR: Imported, but placing failed: " + e.toString();
    }
}
