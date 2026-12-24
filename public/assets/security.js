// Document security (gear menu): a password for this document. And Delete document.
// Uses the page's state and helpers from doc.js.
const secDlg = $('#secDlg'),
  secForm = $('#secForm'),
  secPw = $('#secPw'),
  secErr = $('#secErr'),
  secState = $('#secState'),
  secRemove = $('#secRemove');

async function openSecurity() {
  closeMenu();
  if (!doc.canSecurity) {
    // asking first beats filling in a form that then gets refused
    if (!(await askPassword())) return;
    await refreshAccess();
    if (!doc.canSecurity) {
      toast("That password doesn't allow changing security settings.");
      return;
    }
  }
  secPw.value = '';
  secErr.textContent = '';
  secState.textContent = doc.lock
    ? `A password is set. It protects ${doc.lock === 'view' ? 'viewing and editing' : 'editing'}.`
    : 'No password is set: anyone with the link can edit.';
  secPw.placeholder = doc.lock ? 'New password (leave empty to keep)' : 'Password (4 or more characters)';
  secForm.elements.lock.value = doc.lock || 'edit';
  secRemove.hidden = !doc.lock;
  secDlg.showModal();
  secPw.focus();
}

async function submitSecurity(body) {
  secErr.textContent = '';
  const r = await api(`/api/docs/${id}/security`, json('PUT', body));
  const d = await r.json();
  if (!r.ok) {
    secErr.textContent = d.error;
    return;
  }
  if (d.token) DnAuth.setDoc(id, d.token); // whoever sets the password stays unlocked
  Object.assign(doc, {
    rev: d.rev,
    lock: d.lock,
    canEdit: d.canEdit,
    canSecurity: d.canSecurity,
    canDelete: d.canDelete,
  });
  applyAccess();
  secDlg.close();
  toast(d.lock ? 'Password saved.' : 'Password removed.');
}
secForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const body = { lock: secForm.elements.lock.value };
  if (secPw.value) body.password = secPw.value;
  submitSecurity(body);
});
secPw.addEventListener('input', () => {
  secErr.textContent = '';
});
secRemove.addEventListener('click', () => submitSecurity({ remove: true }));
$('#secCancel').addEventListener('click', () => secDlg.close());
secBtn.addEventListener('click', openSecurity);
lockBtn.addEventListener('click', () => (doc.canEdit ? openSecurity() : unlockEdit()));

// ---- delete ----
const delDlg = $('#delDlg'),
  delErr = $('#delErr');

async function openDelete() {
  closeMenu();
  if (!doc.canDelete) {
    if (!(await askPassword())) return;
    await refreshAccess();
    if (!doc.canDelete) {
      toast("That password doesn't allow deleting this document.");
      return;
    }
  }
  delErr.textContent = '';
  $('#delText').textContent =
    `“${nameEl.value || id}” will be deleted. The master password can bring it back for 30 days.`;
  delDlg.showModal();
}
$('#delForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  delErr.textContent = '';
  const r = await api(`/api/docs/${id}`, { method: 'DELETE' });
  if (!r.ok) {
    delErr.textContent = (await r.json()).error;
    return;
  }
  forget();
  location.replace('/'); // so that Back does not return to a deleted document
});
$('#delCancel').addEventListener('click', () => delDlg.close());
$('#delBtn').addEventListener('click', openDelete);
