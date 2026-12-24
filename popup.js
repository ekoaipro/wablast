document.addEventListener('DOMContentLoaded', function() {
  const fetchContactsBtn = document.getElementById('fetchContacts');
  const contactData = document.getElementById('contactData');
  const messageInput = document.getElementById('message');
  const intervalInput = document.getElementById('interval');
  const startButton = document.getElementById('startButton');
  const statusDiv = document.getElementById('status');

  let contacts = [];
  let currentIndex = 0;
  let isSending = false;

  fetchContactsBtn.addEventListener('click', async function() {
    try {
      const response = await fetch('http://localhost/3.0/api.php');
      const data = await response.json();

      if (data.status === 'success') {
        contacts = data.data;
        contactData.value = contacts.map(contact =>
          `${contact.name},${contact.company_name},${contact.phone_number}`
        ).join('\n');
        showStatus('Contacts fetched successfully!', 'success');
      } else {
        showStatus('Error fetching contacts: ' + data.message, 'error');
      }
    } catch (error) {
      showStatus('Error connecting to database: ' + error.message, 'error');
    }
  });

  startButton.addEventListener('click', function() {
    if (isSending) stopSending();
    else startSending();
  });

  function startSending() {
    if (!messageInput.value.trim()) {
      showStatus('Please enter a message template', 'error');
      return;
    }
    if (contacts.length === 0) {
      showStatus('No contacts available. Fetch contacts first.', 'error');
      return;
    }
    isSending = true;
    startButton.textContent = 'Stop Sending';
    currentIndex = 0;
    sendNextMessage();
  }

  function stopSending() {
    isSending = false;
    startButton.textContent = 'Start Sending';
    showStatus('Sending stopped', 'success');
  }

  async function sendNextMessage() {
    if (!isSending) return;
    if (currentIndex >= contacts.length) {
      stopSending();
      showStatus('Sending completed', 'success');
      return;
    }

    const contact = contacts[currentIndex];
    const message = messageInput.value
      .replaceAll('[Name]', contact.name || '')
      .replaceAll('[Company]', contact.company_name || '');

    try {
      if (!isValidPhoneNumber(contact.phone_number)) {
        showStatus(`Skipping invalid number for ${contact.name || 'contact'}`, 'error');
        currentIndex++;
        setTimeout(sendNextMessage, 1000);
        return;
      }

      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      let currentTab = tabs[0];
      if (!currentTab || !currentTab.id) throw new Error('No active browser tab found');

      if (!currentTab.url || !currentTab.url.includes('web.whatsapp.com')) {
        currentTab = await chrome.tabs.create({ url: 'https://web.whatsapp.com' });
        await new Promise(resolve => setTimeout(resolve, 7000));
      }

      const whatsappUrl = `https://web.whatsapp.com/send?phone=${contact.phone_number}&text=${encodeURIComponent(message)}`;
      await chrome.tabs.update(currentTab.id, { url: whatsappUrl });
      await new Promise(resolve => setTimeout(resolve, 5000));

      const sendResult = await chrome.scripting.executeScript({
        target: { tabId: currentTab.id },
        func: async () => {
          const maxAttempts = 30;
          for (let attempt = 0; attempt < maxAttempts; attempt++) {
            const sendButton = document.querySelector('button[aria-label="Send"]');
            if (sendButton) {
              sendButton.click();
              return true;
            }
            await new Promise(resolve => setTimeout(resolve, 1000));
          }
          return false;
        }
      });

      if (sendResult[0] && sendResult[0].result) {
        showStatus(`Message sent to ${contact.name || contact.phone_number}`, 'success');
      } else {
        showStatus(`Could not send message to ${contact.name || contact.phone_number}`, 'error');
      }

      currentIndex++;
      const interval = Math.max(1, Number(intervalInput.value) || 5);
      setTimeout(sendNextMessage, interval * 1000);
    } catch (error) {
      showStatus(`Error with ${contact.name || 'contact'}: ${error.message}`, 'error');
      currentIndex++;
      setTimeout(sendNextMessage, 1000);
    }
  }

  function isValidPhoneNumber(phone) {
    return typeof phone === 'string' && phone.replace(/\D/g, '').length >= 10 && /^[0-9+]+$/.test(phone);
  }

  function showStatus(message, type) {
    statusDiv.textContent = message;
    statusDiv.className = type;
  }
});
