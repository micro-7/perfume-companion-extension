# Spec Delta

## MODIFIED Requirements

### Requirement: Automatic fallback to Ollama when the quota runs out
When Gemini rejects a request because a rate or quota limit is exhausted (HTTP 429 or a quota error), the extension SHALL retry that request on the next available AI in the order Groq, OpenRouter, local Ollama model, without asking the user. Gemini SHALL then be skipped until its cooldown ends (by default, until the time Gemini returns, or 60 seconds). With no Groq or OpenRouter key, the next AI is Ollama, as before.

#### Scenario: Quota exhausted mid-lookup
- **WHEN** Gemini returns HTTP 429 for the notes request and no Groq or OpenRouter key is set
- **THEN** the notes request is retried on Ollama, the Notes card still renders, and the panel shows a small "Using local model" indicator

#### Scenario: Quota exhausted with Groq set up
- **WHEN** Gemini returns HTTP 429 for the notes request and a Groq key is set
- **THEN** the notes request is answered by Groq and the panel shows "Using Groq"

#### Scenario: Cooldown ends
- **WHEN** the Gemini cooldown has ended
- **THEN** the next request goes to Gemini again

#### Scenario: No Gemini key
- **WHEN** no Gemini key is configured but Ollama is reachable, and no Groq or OpenRouter key is set
- **THEN** all requests go to Ollama

### Requirement: Automatic fallback to Ollama when Gemini is busy or unreachable
When a Gemini request still fails with a server error, a timeout or a connection failure after waiting and retrying, the extension SHALL answer that request with the next available AI in the order Groq, OpenRouter, local Ollama model, instead of showing an error. It SHALL NOT do this for a rejected Gemini API key or an unreadable answer.

#### Scenario: Gemini keeps answering 503
- **WHEN** Gemini answers HTTP 503 ("high demand") to a request and to its retries, which wait 2 s and then 6 s, and no Groq or OpenRouter key is set
- **THEN** the request is answered by Ollama and the panel shows the "Using local model" indicator

#### Scenario: One busy moment does not move later requests
- **WHEN** a request fell back to another AI because Gemini was busy and Gemini then recovers
- **THEN** the next request goes to Gemini again, without waiting for a cooldown

#### Scenario: Gemini cannot be reached or takes too long
- **WHEN** a Gemini request cannot connect, or gets no answer within 45 seconds
- **THEN** it is answered by the next available AI

#### Scenario: A bad key is still shown
- **WHEN** Gemini rejects the API key
- **THEN** the panel shows an error about the key and does not use any other AI

#### Scenario: Both are unavailable
- **WHEN** Gemini is busy, no Groq or OpenRouter key is set, and Ollama is not reachable
- **THEN** the panel says Gemini is busy or not reachable and that Ollama is not reachable, and does not call it a quota problem

### Requirement: The saved Gemini key can be removed
The options page SHALL show a "Remove key" button next to a saved key. Pressing it SHALL delete the key at once, without pressing Save, and from then on the extension SHALL use the other AIs that are set up (Groq, OpenRouter, the local model).

#### Scenario: Remove the key
- **WHEN** the user presses "Remove key"
- **THEN** the saved key is deleted, the empty key box is shown, and it stays empty after the page is reloaded

#### Scenario: Saving an empty box keeps the key
- **WHEN** the user presses "Replace key", leaves the box empty and presses Save
- **THEN** the existing key is kept (removing is done only with "Remove key")

## ADDED Requirements

### Requirement: Groq and OpenRouter are optional fallback AIs
The extension SHALL support Groq as the second AI and OpenRouter as the third, each used only when the user has saved a key for it. The order SHALL be Gemini, Groq, OpenRouter, local Ollama model; an AI without a key SHALL be skipped.

#### Scenario: Gemini out of quota, Groq out of quota
- **WHEN** Gemini and Groq both answer with a quota error and an OpenRouter key is set
- **THEN** the request is answered by OpenRouter

#### Scenario: Only OpenRouter set up
- **WHEN** Gemini is out of quota, no Groq key is set and an OpenRouter key is set
- **THEN** the request is answered by OpenRouter, not Groq

#### Scenario: Nothing set up besides Gemini
- **WHEN** no Groq or OpenRouter key is set
- **THEN** the extension behaves exactly as before this change

### Requirement: Groq and OpenRouter limits are respected
A quota error from Groq or OpenRouter SHALL skip that AI until the time it gives (60 seconds if none), and a server error, timeout or connection failure SHALL move that one request on to the next AI without a pause. A request to either SHALL give up after 45 seconds.

#### Scenario: Groq out of quota
- **WHEN** Groq answers HTTP 429 with a retry time of 30 seconds
- **THEN** that request goes to the next AI, and Groq is not asked again for 30 seconds

#### Scenario: Groq busy once
- **WHEN** Groq answers HTTP 503 to one request and then recovers
- **THEN** that request goes to the next AI and the following request is sent to Groq again

### Requirement: A rejected Groq or OpenRouter key does not stop the lookup
When Groq or OpenRouter rejects its key, the extension SHALL skip that AI, answer with the next one, and show a short warning in the panel telling the user to check that key in Options.

#### Scenario: Wrong Groq key
- **WHEN** Gemini is out of quota and Groq answers HTTP 401 to the notes request
- **THEN** the notes are answered by the next AI, and the panel says the Groq key was rejected and to check it in Options

### Requirement: Groq and OpenRouter keys and models are set in Options
The options page SHALL have a section for Groq and one for OpenRouter between the Gemini and Ollama sections, each with a key (stored only in this browser and masked, with Replace key and Remove key), a model with a default (`openai/gpt-oss-120b` for Groq, `openrouter/free` for OpenRouter), and a Test button.

#### Scenario: Sections in order
- **WHEN** the user opens the options page
- **THEN** the AI sections appear in the order Gemini, Groq, OpenRouter, Ollama

#### Scenario: Test a key
- **WHEN** the user presses Test in the Groq section with a valid key
- **THEN** the page says the key works; with a rejected key it says the key was rejected

#### Scenario: Remove a key
- **WHEN** the user presses Remove key in the OpenRouter section
- **THEN** the OpenRouter key is deleted at once and OpenRouter is no longer used

### Requirement: The badge names the AI that answered
When an AI other than Gemini answers any request of a lookup, the panel SHALL show a small badge naming it: "Using Groq", "Using OpenRouter" or "Using local model". If more than one did, the badge SHALL name each.

#### Scenario: Groq and the local model both answered
- **WHEN** Groq answered the notes and the local model answered a later request in the same lookup
- **THEN** the badge reads "Using Groq, local model"

### Requirement: Web search stays with Gemini
Requests that need Google Search SHALL NOT be sent to Groq or OpenRouter.

#### Scenario: Gemini out of quota, Groq set up
- **WHEN** a shop blocks direct reading while Gemini is out of quota and a Groq key is set
- **THEN** that shop's row reads "Not found (search unavailable)" and nothing is sent to Groq for it

### Requirement: No Groq or OpenRouter key in the code
No Groq or OpenRouter API key SHALL appear in the source code, the bundled files or the build output.

#### Scenario: Build checked for keys
- **WHEN** the build output is searched for Groq (`gsk_`) and OpenRouter (`sk-or-`) key patterns
- **THEN** no match is found
