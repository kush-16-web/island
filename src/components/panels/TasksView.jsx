import { useState } from 'react';
import { toggleTask, addTask, deleteTask } from '../../lib/tasks';
import SwipeRow from '../micro/SwipeRow';

export default function TasksView({ tasks, taskStats }) {
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const pct = Math.max(0, Math.min(100, Number(taskStats?.percent) || 0));
  const completedCount = tasks.filter((t) => t.completed).length;
  const r = 7;
  const c = 2 * Math.PI * r;
  const offset = c - (pct / 100) * c;

  return (
    <div className="utility-pane utility-pane--tasks">
      <div className="ios-tasks-card">
        <div className="ios-tasks-list">
          {tasks.map((task) => (
            <SwipeRow
              key={task.id}
              height={46}
              radius={12}
              rowColor={task.completed ? 'rgba(255, 255, 255, 0.025)' : 'rgba(255, 255, 255, 0.06)'}
              drawerColor="#2e303a"
              actionColor="#e5484d"
              actionWidth={68}
              fullSwipe={true}
              label={task.title}
              actions={[
                {
                  id: 'delete',
                  label: 'Delete',
                  color: '#e5484d',
                  onSelect: () => deleteTask(task.id),
                },
                {
                  id: 'toggle',
                  label: task.completed ? 'Undo' : 'Done',
                  color: '#3f3f46',
                  icon: (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ),
                  onSelect: () => toggleTask(task.id),
                },
              ]}
              onTap={() => toggleTask(task.id)}
              onCommit={(a) => {
                if (a?.id === 'delete') deleteTask(task.id);
              }}
            >
              <div className={`ios-task-card-row${task.completed ? ' is-completed' : ''}`}>
                <span className={`ios-task-card-icon${task.completed ? ' is-checked' : ''}`} aria-hidden="true">
                  {task.completed ? (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="8" />
                    </svg>
                  )}
                </span>
                <div className="ios-task-card-body">
                  <span className="ios-task-card-title">{task.title}</span>
                  <span className="ios-task-card-sub">{task.completed ? 'Completed' : 'Tap to complete · Swipe for actions'}</span>
                </div>
              </div>
            </SwipeRow>
          ))}
        </div>

        <form
          className="ios-task-composer ios-task-composer--sleek"
          onSubmit={(e) => {
            e.preventDefault();
            if (newTaskTitle.trim()) {
              addTask(newTaskTitle.trim());
              setNewTaskTitle('');
            }
          }}
        >
          <div className="ios-task-ring-badge" title={`${completedCount} of ${tasks.length} completed (${pct}%)`}>
            <svg width="18" height="18" viewBox="0 0 18 18" className="ios-task-ring-svg" aria-hidden="true">
              <circle cx="9" cy="9" r={r} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="2" />
              <circle
                cx="9"
                cy="9"
                r={r}
                fill="none"
                stroke="rgba(255,255,255,0.72)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={c}
                strokeDashoffset={offset}
                transform="rotate(-90 9 9)"
                style={{ transition: 'stroke-dashoffset 0.35s cubic-bezier(0.16, 1, 0.3, 1)' }}
              />
              <circle
                cx="9"
                cy="9"
                r={r}
                fill="none"
                stroke="var(--music-accent, transparent)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={c}
                strokeDashoffset={offset}
                transform="rotate(-90 9 9)"
                style={{ transition: 'stroke-dashoffset 0.35s cubic-bezier(0.16, 1, 0.3, 1), stroke 0.3s ease' }}
              />
            </svg>
            <span className="ios-task-ring-count">{completedCount}/{tasks.length}</span>
          </div>

          <input
            type="text"
            className="ios-task-input ios-task-input--sleek"
            placeholder="Add a new task…"
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
          />
          <button
            type="submit"
            className="ios-task-plus-btn"
            disabled={!newTaskTitle.trim()}
            aria-label="Add task"
            title="Add task"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        </form>
      </div>
    </div>
  );
}
