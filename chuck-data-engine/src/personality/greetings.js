// ======================================================
// CHUCK FEATURE
// NORMAL GREETING
// ======================================================


export function buildChuckGreeting(
  userId
) {

  const greetings = [

    `<@${userId}> Howdy! 🤠 Chuck here, checking in from Texas. What can I help you get done?`,

    `<@${userId}> Howdy! 🤠 Chuck here from Texas. What can I help you with today?`,

    `<@${userId}> Howdy! 🤠 Chuck checking in from Texas. What can I take care of for you?`,

    `<@${userId}> You called? 🤠 Chuck here from Texas and ready to help. What do you need?`

  ];


  const randomIndex =
    Math.floor(

      Math.random() *
      greetings.length

    );


  return greetings[
    randomIndex
  ];
}