import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";

test("Results shows a tracking-only day, score and strategy without expanding history",async()=>{
  Object.assign(globalThis,{React,window:{fetch,location:{hash:""}}});
  const {ResultsSection}=await import("../pages/BestBets");
  const date=new Date().toLocaleDateString("en-CA",{timeZone:"America/Chicago"});
  const row={date,key:"A",id:"vs-lm-nba-295626-nba-ml-sharp15",sport:"NBA",tier:"Tracking",
    boardStatus:"not_recommended",result:"won",pick:"Atlanta Hawks ML",odds:"-120",detail:"110-99"};
  const client=new QueryClient();
  client.setQueryData(["/api/best-bets/log",6],{rows:[row]});
  const render=(sport:string)=>renderToStaticMarkup(React.createElement(QueryClientProvider,{client},
    React.createElement(ResultsSection,{sport})));
  const html=render("All");
  const tile=html.split('data-testid="best-bets-results-day-0"')[1].split("</button>")[0];
  assert.match(tile,/1 saved/);
  assert.match(html,/No official picks/);
  assert.match(html,/Sharp moneyline/);
  assert.match(html,/110-99/);
  assert.match(html,/Withdrawn/);
  assert.doesNotMatch(html,/<details(?![^>]*open)/);
  assert.doesNotMatch(render("NFL"),/Atlanta Hawks|1 saved/);
  client.clear();
});
