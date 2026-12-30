module Main where

import Prelude

import Effect (Effect)
import Effect.Console (log)
import Maze

countDown :: Int -> Int -> Int
countDown n acc = if n == 0 then acc else countDown (n - 1) (acc + 1)

walk :: Int -> Effect Unit
walk steps = do
  move
  when (steps > 1) do
    walk (steps - 1)

main :: Effect Unit
main = do
  ahead <- canMove
  let total = countDown 3 0
  when ahead do
    walk 2
  turnLeft
  log (show total)
