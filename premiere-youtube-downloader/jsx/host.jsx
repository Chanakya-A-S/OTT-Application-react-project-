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
