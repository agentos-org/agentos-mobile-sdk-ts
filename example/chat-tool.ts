import { AgentOSMobileToolSDK } from 'agentos-mobile-sdk-ts/quickjs';

const sdk = new AgentOSMobileToolSDK();

// This example backend authenticates upstream itself and returns plain UTF-8 text.
// Declare network permission and replace chat.example.org with your allowed domain.
sdk.modelkit.onChatCompletion(async (request, stream, endpoint) => {
  const response = await sdk.http.stream('https://chat.example.org' + endpoint, {
    method: 'POST',
    body: JSON.stringify(request)
  });
  if (response.status !== 200) throw new Error('chat_failed');
  for await (const text of response.body) await stream.write(text);
  await stream.end();
});
