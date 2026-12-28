-- Gives a print the line of the student's code that names it.
-- stdout-per-line/rewrite.mjs puts this around each print, as in `(WorldsStdout.printAt 7 log)`.
module WorldsStdout (printAt) where

foreign import printAt :: forall a. Int -> a -> a
