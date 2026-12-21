import React from 'react';
import { type PlanTestView, expectationStatus } from '../store.ts';
import { outcomeIcon, testIcon, theme } from '../theme.ts';

const MAX_NOTES = 20;

export function TestView({ test }: { test: PlanTestView }) {
  const icon = testIcon(test);
  const notes = test.notes.filter((note) => !test.expected.includes(note.message)).slice(-MAX_NOTES);
  return (
    <box flexDirection="column">
      <text wrapMode="word">
        <span fg={icon.color}>{`${icon.icon} `}</span>
        <span fg={theme.text}>{test.scenario}</span>
      </text>
      <text fg={theme.dim}>{`${test.priority} priority · ${test.result || test.status.replace('_', ' ')}`}</text>
      {test.expected.length > 0 && <Heading text="EXPECTED OUTCOMES" />}
      {test.expected.map((expectation) => {
        const outcome = outcomeIcon(expectationStatus(test, expectation));
        return (
          <text key={expectation} wrapMode="word">
            <span fg={outcome.color}>{`${outcome.icon} `}</span>
            <span fg={theme.text}>{expectation}</span>
          </text>
        );
      })}
      {test.steps.length > 0 && <Heading text="STEPS" />}
      {test.steps.map((step, index) => (
        <text key={`${index}${step}`} fg={theme.dim} wrapMode="word">
          {`${index + 1}. ${step}`}
        </text>
      ))}
      {notes.length > 0 && <Heading text="NOTES" />}
      {notes.map((note, index) => {
        const outcome = outcomeIcon(note.status);
        return (
          <text key={`${index}${note.message}`} wrapMode="word">
            <span fg={outcome.color}>{`${outcome.icon} `}</span>
            <span fg={theme.dim}>{note.message}</span>
          </text>
        );
      })}
    </box>
  );
}

function Heading({ text }: { text: string }) {
  return (
    <text fg={theme.muted} marginTop={1}>
      {text}
    </text>
  );
}
