// Help page: what a user needs to know, in the order they meet it.
const SECTIONS: [string, string, React.ReactNode][] = [
  ['saving', 'Saving and asking', <>
    <p>Write a statement and I save it. Ask a question, starting with who, what, when, where, why, how or which, or ending with a question mark, and I answer without saving anything.</p>
    <p>The label under the message box shows which one I will do before you press Send.</p>
  </>],
  ['answers', 'How I answer', <p>I answer only from what you saved. If I don&apos;t know, I say so instead of guessing. Choose <strong>Show how I know</strong> under an answer to see the facts behind it.</p>],
  ['undo', 'Changing your mind', <p>Choose <strong>Undo</strong> right after I save something, or <strong>Forget</strong> on any fact in the memory panel. When you tell me a new value, like a moved date, the old one is kept as past.</p>],
  ['graph', 'The graph', <p>The Graph view in the memory panel shows the people, projects and tools you mentioned, joined by what you said about them. Solid lines are current, dashed lines are past. Pick a name to list what I know about it.</p>],
  ['files', 'Files', <p>On the Files page, add a PDF, text, Markdown, code or config file up to 5 MB. I read it and learn its facts, and you can ask about them in chat. Removing a file stops me using it.</p>],
  ['insights', 'Insights', <p><strong>Tokens per reply</strong> is how much text I sent the model, compared with sending the whole chat. <strong>Used graph</strong> means the answer drew on the graph. <strong>Score</strong> and <strong>answer quality</strong> come from the scoring model you picked in setup.</p>],
  ['mcp', 'Connecting other apps', <p>Letting other AI apps, like Claude Desktop, use your memory through MCP is planned. It is not available yet.</p>],
];

export default function Help() {
  return (
    <div style={{ flex: 1, display: 'flex', flexWrap: 'wrap', gap: 24, padding: '32px 24px 56px', justifyContent: 'center' }}>
      <nav aria-label="On this page" style={{ flex: '1 1 200px', maxWidth: 240 }}>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {SECTIONS.map(([id, title]) => <li key={id}><a className="nav" href={`#${id}`}>{title}</a></li>)}
        </ul>
      </nav>
      <main id="main" style={{ flex: '999 1 560px', minWidth: 0, maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <h1 className="h1">Help</h1>
        {SECTIONS.map(([id, title, body]) => (
          <section key={id} id={id} aria-labelledby={`${id}-h`} className="card" style={{ gap: 10 }}>
            <h2 id={`${id}-h`} className="h2">{title}</h2>
            {body}
          </section>
        ))}
      </main>
    </div>
  );
}
