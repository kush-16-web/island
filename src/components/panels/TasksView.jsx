import { useState } from 'react';
import { toggleTask, addTask, deleteTask } from '../../lib/tasks';

export default function TasksView({ tasks, taskStats }) {
  const [newTaskTitle, setNewTaskTitle] = useState('');

  return (
    <div className="utility-pane utility-pane--tasks">
      <div className="ios-tasks-card">
        <div className="ios-tasks-progress-row">
          <div className="ios-tasks-progress-track">
            <div className="ios-tasks-progress-fill" style={{ width: `${taskStats.percent}%` }} />
          </div>
          <span className="ios-tasks-progress-label">{taskStats.percent}% done</span>
        </div>

        <div className="ios-tasks-list">
          {tasks.map((task) => (
            <div
              key={task.id}
              className={`ios-task-item${task.completed ? ' is-completed' : ''}`}
              onClick={() => toggleTask(task.id)}
            >
              <button
                type="button"
                className={`ios-task-checkbox${task.completed ? ' is-checked' : ''}`}
                aria-label={task.completed ? 'Mark uncompleted' : 'Mark completed'}
              >
                {task.completed && (
                  <svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 8.5l3.5 3.5 6.5-7" />
                  </svg>
                )}
              </button>
              <span className="ios-task-text">{task.title}</span>
              <button
                type="button"
                className="ios-task-delete"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteTask(task.id);
                }}
                title="Delete task"
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <form
          className="ios-task-composer"
          onSubmit={(e) => {
            e.preventDefault();
            if (newTaskTitle.trim()) {
              addTask(newTaskTitle.trim());
              setNewTaskTitle('');
            }
          }}
        >
          <input
            type="text"
            className="ios-task-input"
            placeholder="Add a new task…"
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
          />
          <button type="submit" className="ios-task-add-btn" disabled={!newTaskTitle.trim()}>
            Add
          </button>
        </form>
      </div>
    </div>
  );
}
