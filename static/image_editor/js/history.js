window.EditorHistory = (() => {
  const undoStack = [], redoStack = [];
  const limit = 80;
  const clone = value => JSON.parse(JSON.stringify(value));
  function push(state) {
    undoStack.push(clone(state));
    if (undoStack.length > limit) undoStack.shift();
    redoStack.length = 0;
    updateButtons();
  }
  function undo(current) {
    if (!undoStack.length) return null;
    redoStack.push(clone(current));
    updateButtons();
    return undoStack.pop();
  }
  function redo(current) {
    if (!redoStack.length) return null;
    undoStack.push(clone(current));
    updateButtons();
    return redoStack.pop();
  }
  function restore(undoItems, redoItems) {
    undoStack.splice(0, undoStack.length, ...(undoItems || []));
    redoStack.splice(0, redoStack.length, ...(redoItems || []));
    updateButtons();
  }
  function snapshot(){return {undo:clone(undoStack),redo:clone(redoStack)};}
  function updateButtons(){
    document.getElementById("undoButton").disabled = !undoStack.length;
    document.getElementById("redoButton").disabled = !redoStack.length;
  }
  return {push,undo,redo,restore,snapshot};
})();
