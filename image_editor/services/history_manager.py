from copy import deepcopy

class HistoryManager:
    """JSON互換の編集状態を保持するUndo/Redo管理。"""
    def __init__(self, limit=100):
        self.limit = limit
        self.undo_stack = []
        self.redo_stack = []

    def push(self, state):
        self.undo_stack.append(deepcopy(state))
        if len(self.undo_stack) > self.limit:
            self.undo_stack.pop(0)
        self.redo_stack.clear()

    def undo(self, current_state):
        if not self.undo_stack:
            return current_state
        self.redo_stack.append(deepcopy(current_state))
        return self.undo_stack.pop()

    def redo(self, current_state):
        if not self.redo_stack:
            return current_state
        self.undo_stack.append(deepcopy(current_state))
        return self.redo_stack.pop()
