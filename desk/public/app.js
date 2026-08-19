const thread = document.getElementById("thread");
const form = document.getElementById("composer");
const input = document.getElementById("input");
const sendButton = document.getElementById("send");
const statusBar = document.getElementById("status");
const conversationId = crypto.randomUUID();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function clearWelcome() {
  document.querySelector(".welcome")?.remove();
}

function scrollDown() {
  thread.scrollTop = thread.scrollHeight;
}

function addMessage(who, text, variant) {
  clearWelcome();
  const wrap = el("div", `msg msg-${variant}`);
  wrap.append(el("div", "who", who), el("div", "bubble", text));
  thread.append(wrap);
  scrollDown();
  return wrap;
}

function addSteps(steps) {
  if (!steps?.length) return;
  const labels = {
    send_email: "drafted an email",
    web_search: "searched the web",
    get_datetime: "checked the time",
  };
  const wrap = el("div", "msg");
  const row = el("div", "steps");
  for (const step of steps) {
    const label = labels[step.tool] || step.tool;
    row.append(el("span", "step", step.ok ? label : `${label} — failed`));
  }
  wrap.append(row);
  thread.append(wrap);
}

// Renders the approval card for an email Nova wrote. Nothing is sent until the
// Send button here is pressed.
function addDraft(draft) {
  const wrap = el("div", "msg");
  const card = el("div", "draft");

  const head = el("div", "draft-head");
  const headTitle = el("span", null, "Email ready to send");
  const headPill = el("span", "pill", "needs your approval");
  head.append(headTitle, headPill);

  const body = el("div", "draft-body");
  const to = el("div", "draft-row");
  to.append(el("b", null, "To: "), document.createTextNode(draft.to.join(", ")));
  body.append(to);
  if (draft.cc?.length) {
    const cc = el("div", "draft-row");
    cc.append(el("b", null, "Cc: "), document.createTextNode(draft.cc.join(", ")));
    body.append(cc);
  }

  const subject = el("input");
  subject.value = draft.subject;
  subject.setAttribute("aria-label", "Subject");

  const message = el("textarea");
  message.rows = Math.min(14, Math.max(5, draft.body.split("\n").length + 1));
  message.value = draft.body;
  message.setAttribute("aria-label", "Message body");

  body.append(subject, message);

  const actions = el("div", "draft-actions");
  const send = el("button", "btn btn-send", "Send email");
  const cancel = el("button", "btn btn-cancel", "Discard");
  actions.append(send, cancel);

  const result = el("div", "draft-result");

  send.addEventListener("click", async () => {
    send.disabled = true;
    cancel.disabled = true;
    result.className = "draft-result";
    result.textContent = "Sending…";
    try {
      // Save any edits made in the card before sending.
      await fetch(`/api/drafts/${draft.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: subject.value, body: message.value }),
      });
      const response = await fetch(`/api/drafts/${draft.id}/send`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Send failed.");
      result.className = "draft-result ok";
      result.textContent = `Sent to ${draft.to.join(", ")}.`;
      headTitle.textContent = "Email sent";
      headPill.textContent = "sent";
      headPill.classList.add("pill-ok");
      subject.disabled = true;
      message.disabled = true;
      actions.remove();
    } catch (err) {
      result.className = "draft-result bad";
      result.textContent = err.message;
      send.disabled = false;
      cancel.disabled = false;
    }
  });

  cancel.addEventListener("click", async () => {
    await fetch(`/api/drafts/${draft.id}/cancel`, { method: "POST" });
    result.className = "draft-result";
    result.textContent = "Discarded.";
    headTitle.textContent = "Email discarded";
    headPill.textContent = "not sent";
    subject.disabled = true;
    message.disabled = true;
    actions.remove();
  });

  card.append(head, body, actions, result);
  wrap.append(card);
  thread.append(wrap);
  scrollDown();
}

async function ask(text) {
  addMessage("You", text, "user");
  const pending = addMessage("Nova", "Thinking", "nova");
  pending.querySelector(".bubble").className = "bubble typing";

  sendButton.disabled = true;
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text, conversationId }),
    });
    const data = await response.json();
    pending.remove();

    if (!response.ok) {
      addMessage("Nova", data.error || "Something went wrong.", "error");
      return;
    }

    addSteps(data.steps);
    addMessage("Nova", data.reply, "nova");
    for (const draft of data.drafts || []) addDraft(draft);
  } catch (err) {
    pending.remove();
    addMessage("Nova", `Couldn't reach the Nova server: ${err.message}`, "error");
  } finally {
    sendButton.disabled = false;
    input.focus();
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  input.style.height = "auto";
  ask(text);
});

// Enter sends, Shift+Enter makes a new line.
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});

input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
});

document.querySelectorAll(".suggestion").forEach((button) => {
  button.addEventListener("click", () => ask(button.textContent.trim()));
});

document.getElementById("reset").addEventListener("click", async () => {
  await fetch("/api/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId }),
  });
  location.reload();
});

// Shows at a glance which model is answering and which mailbox is connected.
async function loadStatus() {
  try {
    const data = await (await fetch("/api/status")).json();
    statusBar.replaceChildren();

    const model = el(
      "span",
      `pill ${data.model.ready ? "pill-ok" : "pill-warn"}`,
      data.model.ready ? `${data.model.label} · ${data.model.model}` : "No model configured"
    );
    if (data.model.hint) model.title = data.model.hint;

    const emailReady = data.email.ready && data.email.connected !== false;
    const email = el(
      "span",
      `pill ${emailReady ? "pill-ok" : "pill-warn"}`,
      emailReady ? `Email: ${data.email.account}` : "Email not set up"
    );
    if (data.email.hint) email.title = data.email.hint;

    statusBar.append(model, email);
  } catch {
    statusBar.replaceChildren(el("span", "pill pill-warn", "Server unreachable"));
  }
}

loadStatus();
