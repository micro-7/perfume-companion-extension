# Spec Delta

## ADDED Requirements

### Requirement: Groq and OpenRouter answers get the local model's checks
Every check the extension applies to the local model's perfume detection (the name must be in the page title or address, a brand repeated as the name is rejected, a rarely shown page price is replaced by the common one, one second try, the Fragrantica address as the last resort) SHALL also apply when Groq or OpenRouter answers. Gemini answers SHALL still be used as they are, with no extra request.

#### Scenario: OpenRouter names a perfume from the sidebar
- **WHEN** the user is on fragrantica.com/perfume/Dior/Sauvage-31861.html and OpenRouter answers "Cool Water by YVIDOFF" twice
- **THEN** the panel shows Sauvage by Dior, read from the address

#### Scenario: Groq gives another product's price
- **WHEN** Groq gives ₹298 for a page that shows ₹17,900 five times and ₹298 once
- **THEN** the page price used for savings is ₹17,900

#### Scenario: Gemini still unchecked
- **WHEN** Gemini answers, whatever the perfume
- **THEN** its answer is used and no second request is made
