const form = document.querySelector('[data-intake-form]');

if (form) {
  const steps = [...form.querySelectorAll('[data-intake-step]')];
  const markers = [...form.querySelectorAll('[data-step-marker]')];
  const notice = form.querySelector('[data-intake-error]');
  const submitButton = form.querySelector('[data-intake-submit]');
  const nextButton = form.querySelector('[data-intake-next]');
  const backButton = form.querySelector('[data-intake-back]');
  const success = document.querySelector('[data-intake-success]');
  const confirmation = success.querySelector('[data-confirmation-message]');
  const introRow = success.querySelector('[data-introduction-row]');
  const introLink = success.querySelector('[data-introduction-link]');
  const initialSubmitText = submitButton.textContent.trim();
  const maximumCvBytes = 5 * 1024 * 1024;
  let currentStep;
  let sending = false;

  function setNotice(message = '') {
    notice.textContent = message;
    notice.hidden = !message;
  }

  function showStep(step, focusHeading = false) {
    currentStep = step;
    for (const section of steps) section.hidden = section.dataset.intakeStep !== step;
    for (const marker of markers) {
      if (marker.dataset.stepMarker === step) marker.setAttribute('aria-current', 'step');
      else marker.removeAttribute('aria-current');
    }
    if (focusHeading) form.querySelector(`[data-intake-step="${step}"] h2`).focus();
  }

  function paintFieldError(input, message) {
    const error = document.getElementById(`${input.id}-error`);
    if (!error) return;
    error.textContent = message;
    error.hidden = !message;
    const describedBy = (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(id => id && id !== error.id);
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      describedBy.push(error.id);
    } else {
      input.removeAttribute('aria-invalid');
    }
    if (describedBy.length) input.setAttribute('aria-describedby', describedBy.join(' '));
    else input.removeAttribute('aria-describedby');
  }

  function fieldsIn(section) {
    return [...section.querySelectorAll('input:not([type="hidden"]), select, textarea')];
  }

  function validPhone(value) {
    const digits = value.replace(/\D/g, '').length;
    return /^\+?[\d\s().-]+$/.test(value) && digits >= 8 && digits <= 15;
  }

  function validationMessage(input) {
    if (input.required && !input.value.trim()) return input.type === 'file' ? 'Voeg je cv als pdf toe.' : 'Vul dit veld in.';
    if (input.type === 'file' && input.files[0]?.size > maximumCvBytes) return 'Je cv mag maximaal 5 MB zijn.';
    if (input.type === 'file' && input.files[0] && !/\.pdf$/i.test(input.files[0].name)) return 'Kies een cv als pdf.';
    if (input.type === 'email' && input.validity.typeMismatch) return 'Vul een geldig e-mailadres in.';
    if (input.type === 'tel' && input.value.trim() && !validPhone(input.value.trim())) return 'Vul een geldig telefoonnummer in.';
    if (input.type === 'url' && input.validity.typeMismatch) return 'Vul een geldige LinkedIn-link in die begint met https://.';
    if (input.type === 'number' && !input.validity.valid) return 'Vul een heel aantal minuten tussen 0 en 240 in.';
    if (input.maxLength > 0 && input.value.length > input.maxLength) return `Gebruik maximaal ${input.maxLength} tekens.`;
    return '';
  }

  function presentErrors(errors) {
    let firstInvalid;
    for (const field of fieldsIn(form)) {
      const error = errors[field.name] ?? '';
      paintFieldError(field, error);
      if (error && !firstInvalid) firstInvalid = field;
    }
    if (firstInvalid) {
      showStep(firstInvalid.closest('[data-intake-step]').dataset.intakeStep);
      firstInvalid.focus();
    }
  }

  function validate(section) {
    const errors = {};
    for (const field of fieldsIn(section)) {
      const message = validationMessage(field);
      if (message) errors[field.name] = message;
    }
    presentErrors(errors);
    if (!Object.keys(errors).length) return true;
    setNotice('Controleer de gemarkeerde velden.');
    return false;
  }

  function goForward() {
    setNotice();
    if (validate(steps[0])) showStep('2', true);
  }

  function complete(data) {
    form.reset();
    form.hidden = true;
    confirmation.textContent = data.confirmationMessage;
    if (data.introduction?.href && data.introduction?.label) {
      introLink.href = data.introduction.href;
      introLink.textContent = data.introduction.label;
      introRow.hidden = false;
    }
    success.hidden = false;
    success.querySelector('h2').focus();
  }

  nextButton.addEventListener('click', goForward);
  backButton.addEventListener('click', () => {
    if (!sending) showStep('1', true);
  });
  form.addEventListener('input', event => {
    if (event.target.matches('input, select, textarea')) paintFieldError(event.target, '');
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (sending) return;
    if (currentStep === '1') {
      goForward();
      return;
    }
    setNotice();
    if (!validate(form)) return;

    const data = new FormData(form);
    sending = true;
    submitButton.disabled = true;
    backButton.disabled = true;
    submitButton.textContent = 'Aanvraag versturen…';
    form.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        body: data,
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(25000),
      });
      const result = await response.json();
      if (response.ok && typeof result.confirmationMessage === 'string') {
        complete(result);
      } else {
        if (result.submissionId) form.elements.submission_id.value = result.submissionId;
        setNotice(result.message ?? 'De aanvraag kon niet worden verstuurd. Je invoer is behouden. Probeer het opnieuw.');
        presentErrors(result.errors ?? {});
      }
    } catch {
      setNotice('De aanvraag kon niet worden verstuurd. Je invoer is behouden. Probeer het opnieuw.');
    } finally {
      sending = false;
      submitButton.disabled = false;
      backButton.disabled = false;
      submitButton.textContent = initialSubmitText;
      form.removeAttribute('aria-busy');
    }
  });
  form.noValidate = true;
  form.classList.add('intake-enhanced');
  showStep(form.dataset.errorStep ?? '1');
}
