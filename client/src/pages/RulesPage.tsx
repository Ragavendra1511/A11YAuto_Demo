import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import { SeverityBadge } from '../components/StatusBadge';
import type { CustomRuleRecord, IssueSeverity, ScanType } from '../types';

export function RulesPage() {
  const [rules, setRules] = useState<CustomRuleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<CustomRuleRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Create form state
  const [ruleCode, setRuleCode] = useState('');
  const [title, setTitle] = useState('');
  const [type, setType] = useState<ScanType>('web');
  const [severity, setSeverity] = useState<IssueSeverity>('moderate');
  const [standardRef, setStandardRef] = useState('WCAG 2.4.4');
  const [version, setVersion] = useState('1.0.0');
  const [description, setDescription] = useState('');
  const [remediation, setRemediation] = useState('');
  const [definitionJson, setDefinitionJson] = useState(
    '{"selector":"a[href]","forbiddenExactText":["click here","read more"]}'
  );
  const [passingSample, setPassingSample] = useState('<a href="/docs">Read documentation</a>');
  const [failingSample, setFailingSample] = useState('<a href="/docs">Click here</a>');
  const [enableImmediately, setEnableImmediately] = useState(true);
  const [verifying, setVerifying] = useState(false);

  const applyTemplate = (templateId: string) => {
    setError(null);
    setMessage(null);
    if (templateId === 'heading-review') {
      setRuleCode('heading-review');
      setTitle('Text that looks like a heading without heading markup');
      setType('web');
      setSeverity('moderate');
      setStandardRef('WCAG 1.3.1');
      setDescription(
        'Finds short, standalone text that is larger or bolder than body text and introduces the content below it, but has no heading markup.'
      );
      setRemediation(
        'If the text introduces a section, mark it up with <h1> to <h6> at the correct level. If it is only visual emphasis, mark it as a false positive.'
      );
      setDefinitionJson(
        JSON.stringify(
          {
            rule: {
              selector: 'p, div, span, strong, b',
              all: ['check-visual-heading'],
            },
            checks: [
              {
                id: 'check-visual-heading',
                evaluate: `function(node) {
  if (node.closest('h1,h2,h3,h4,h5,h6,[role="heading"],nav,button,a')) return true;
  if (node.querySelector('h1,h2,h3,h4,h5,h6,p,div,ul,ol,table')) return true;
  var text = (node.textContent || '').trim();
  if (!text || text.length < 3 || text.length > 90) return true;
  var style = window.getComputedStyle(node);
  var bodyStyle = window.getComputedStyle(document.body);
  var nodeSize = parseFloat(style.fontSize) || 16;
  var bodySize = parseFloat(bodyStyle.fontSize) || 16;
  var weight = parseInt(style.fontWeight, 10) || 400;
  var isLargerOrBolder = nodeSize >= bodySize * 1.15 || weight >= 600;
  var hasFollowingContent = Boolean(node.nextElementSibling && (node.nextElementSibling.textContent || '').trim().length > 0);
  if (isLargerOrBolder && hasFollowingContent) return undefined;
  return true;
}`,
              },
            ],
          },
          null,
          2
        )
      );
      setPassingSample(
        '<main><h2>About AccessLens</h2><p>Body paragraph explaining the tool.</p></main>'
      );
      setFailingSample(
        '<main><p style="font-size:24px;font-weight:700">About AccessLens</p><p>Body paragraph explaining the tool.</p></main>'
      );
    } else if (templateId === 'generic-link') {
      setRuleCode('team-generic-link-text');
      setTitle('Avoid generic "click here" or "read more" link text');
      setType('web');
      setSeverity('moderate');
      setStandardRef('WCAG 2.4.4');
      setDescription('Links should describe their destination without relying on surrounding context.');
      setRemediation('Replace generic labels like "click here" with descriptive link text.');
      setDefinitionJson(
        JSON.stringify(
          { selector: 'a[href]', forbiddenExactText: ['click here', 'read more', 'learn more'] },
          null,
          2
        )
      );
      setPassingSample('<a href="/docs">Read documentation</a>');
      setFailingSample('<a href="/docs">Click here</a>');
    } else if (templateId === 'required-attr') {
      setRuleCode('team-img-decoding');
      setTitle('Images must include decoding attribute');
      setType('web');
      setSeverity('minor');
      setStandardRef('Team Best Practice');
      setDescription('Checks that <img> elements include a required attribute.');
      setRemediation('Add the required attribute to the element.');
      setDefinitionJson(JSON.stringify({ selector: 'img', requiredAttribute: 'alt' }, null, 2));
      setPassingSample('<img src="logo.png" alt="AccessLens" />');
      setFailingSample('<img src="logo.png" />');
    }
  };

  const loadRules = async () => {
    try {
      const res = await api.listRules();
      setRules(res.rules);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load custom rules.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRules();
  }, []);

  const handleToggle = async (rule: CustomRuleRecord) => {
    setError(null);
    setMessage(null);
    try {
      const res = await api.updateRule(rule.id, { enabled: !rule.enabled });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? res.rule : r)));
      setMessage(
        `${res.rule.ruleCode} ${res.rule.enabled ? 'enabled' : 'disabled'}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to toggle rule.');
    }
  };

  const handleVerifySamples = async () => {
    setError(null);
    setMessage(null);
    setVerifying(true);
    try {
      await api.verifyRule({
        ruleCode: ruleCode || 'verify-rule',
        title: title || 'Verify rule',
        type,
        severity,
        standardRef,
        description,
        remediation,
        version,
        definitionJson,
        passingTestSample: passingSample,
        failingTestSample: failingSample,
      });
      setMessage('Verification passed: passing test file produced 0 issues and failing test file triggered the rule.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const res = await api.createRule({
        ruleCode,
        title,
        type,
        severity,
        standardRef,
        description,
        remediation,
        version,
        definitionJson,
        passingTestSample: passingSample,
        failingTestSample: failingSample,
        enabled: enableImmediately,
      });
      setRules((prev) => [res.rule, ...prev]);
      setRuleCode('');
      setTitle('');
      setDescription('');
      setRemediation('');
      setShowCreate(false);
      setMessage(`Custom rule "${res.rule.ruleCode}" created.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create rule.');
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!confirmDelete) return;
    setError(null);
    setMessage(null);
    try {
      await api.deleteRule(confirmDelete.id);
      setRules((prev) => prev.filter((r) => r.id !== confirmDelete.id));
      setMessage(`Deleted rule "${confirmDelete.ruleCode}".`);
      setConfirmDelete(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete rule.');
      setConfirmDelete(null);
    }
  };

  return (
    <div className="stack-24">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <h1 className="page-title">Custom rules</h1>
          <p className="page-subtitle">
            Manage team rules for web and PDF scans. Rules require passing and failing samples before enabling.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setShowCreate((prev) => !prev)}
        >
          {showCreate ? 'Close form' : 'Add custom rule'}
        </button>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="alert alert-success" role="status" aria-live="polite">
          {message}
        </div>
      )}

      {showCreate && (
        <form onSubmit={handleCreate} className="card stack-16">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>New custom rule</h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="field-hint">Load template:</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => applyTemplate('heading-review')}
              >
                Visual heading (heading-review)
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => applyTemplate('generic-link')}
              >
                Generic link text
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => applyTemplate('required-attr')}
              >
                Required attribute
              </button>
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="rule-code">Rule ID</label>
              <input
                id="rule-code"
                type="text"
                className="input"
                placeholder="team-button-label"
                required
                value={ruleCode}
                onChange={(e) => setRuleCode(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="rule-title">Title</label>
              <input
                id="rule-title"
                type="text"
                className="input"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="rule-type">Type</label>
              <select
                id="rule-type"
                className="select"
                value={type}
                onChange={(e) => setType(e.target.value as ScanType)}
              >
                <option value="web">Web</option>
                <option value="pdf">PDF</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="rule-severity">Severity</label>
              <select
                id="rule-severity"
                className="select"
                value={severity}
                onChange={(e) => setSeverity(e.target.value as IssueSeverity)}
              >
                <option value="critical">Critical</option>
                <option value="serious">Serious</option>
                <option value="moderate">Moderate</option>
                <option value="minor">Minor</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="rule-standard">Standard reference</label>
              <input
                id="rule-standard"
                type="text"
                className="input"
                required
                value={standardRef}
                onChange={(e) => setStandardRef(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="rule-version">Version</label>
              <input
                id="rule-version"
                type="text"
                className="input"
                required
                value={version}
                onChange={(e) => setVersion(e.target.value)}
              />
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="rule-desc">Description</label>
              <textarea
                id="rule-desc"
                className="textarea"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="rule-fix">Fix guidance</label>
              <textarea
                id="rule-fix"
                className="textarea"
                required
                value={remediation}
                onChange={(e) => setRemediation(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="rule-def">Rule definition JSON (axe-core rule/check or shorthand)</label>
            <textarea
              id="rule-def"
              className="textarea"
              style={{ minHeight: 130, fontFamily: 'var(--font-mono)', fontSize: 14 }}
              value={definitionJson}
              onChange={(e) => setDefinitionJson(e.target.value)}
            />
            <span className="field-hint">
              Must match the HTML elements in your passing and failing test files. Use a template above or native axe-core <code>{`{"rule": {...}, "checks": [...]}`}</code> format.
            </span>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="rule-pass-sample">Passing test sample or file (.html / .txt)</label>
              <input
                type="file"
                accept=".html,.htm,.txt"
                aria-label="Upload passing test file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void f.text().then((txt) => setPassingSample(txt));
                }}
              />
              <textarea
                id="rule-pass-sample"
                className="textarea"
                required
                value={passingSample}
                onChange={(e) => setPassingSample(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="rule-fail-sample">Failing test sample or file (.html / .txt)</label>
              <input
                type="file"
                accept=".html,.htm,.txt"
                aria-label="Upload failing test file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void f.text().then((txt) => setFailingSample(txt));
                }}
              />
              <textarea
                id="rule-fail-sample"
                className="textarea"
                required
                value={failingSample}
                onChange={(e) => setFailingSample(e.target.value)}
              />
            </div>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
            <input
              type="checkbox"
              checked={enableImmediately}
              onChange={(e) => setEnableImmediately(e.target.checked)}
            />
            Enable rule after verifying passing and failing test files
          </label>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={verifying}
              onClick={() => void handleVerifySamples()}
            >
              {verifying ? 'Verifying test files...' : 'Run test file verification'}
            </button>
            <button type="submit" className="btn btn-secondary">
              Save custom rule
            </button>
          </div>
        </form>
      )}

      <section className="card" aria-label="Custom rules table">
        {loading ? (
          <p className="field-hint" style={{ margin: 0 }}>
            Loading custom rules...
          </p>
        ) : rules.length === 0 ? (
          <p className="field-hint" style={{ margin: 0 }}>
            No custom rules yet. Add a custom rule to extend AccessLens checks.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table responsive-table">
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">Title</th>
                  <th scope="col">Type</th>
                  <th scope="col">Severity</th>
                  <th scope="col">Version</th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id}>
                    <td data-label="ID">
                      <code>{rule.ruleCode}</code>
                    </td>
                    <td data-label="Title">{rule.title}</td>
                    <td data-label="Type">{rule.type === 'web' ? 'Web' : 'PDF'}</td>
                    <td data-label="Severity">
                      <SeverityBadge severity={rule.severity} />
                    </td>
                    <td data-label="Version">{rule.version}</td>
                    <td data-label="Status">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.enabled}
                        aria-label={`Toggle rule ${rule.ruleCode}`}
                        className="switch-btn"
                        onClick={() => void handleToggle(rule)}
                      >
                        {rule.enabled ? 'On' : 'Off'}
                      </button>
                    </td>
                    <td data-label="Actions">
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        onClick={() => setConfirmDelete(rule)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {confirmDelete && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-rule-title"
        >
          <div className="modal-panel stack-16" style={{ maxWidth: 480 }}>
            <h2 id="confirm-delete-rule-title" style={{ margin: 0, fontSize: 18 }}>
              Delete custom rule?
            </h2>
            <p style={{ margin: 0 }}>
              Remove custom rule <code>{confirmDelete.ruleCode}</code> ({confirmDelete.title})?
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmDelete(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger-outline"
                onClick={() => void handleDeleteConfirmed()}
              >
                Delete rule
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
