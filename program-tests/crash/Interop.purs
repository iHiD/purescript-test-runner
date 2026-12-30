module Interop (exec, at) where

import Effect (Effect)

-- Sends a call and returns the reply's value.
foreign import exec :: String -> Array String -> Effect String

-- Gives a world function the line of the student's code that names it.
-- The build puts this around each one, as in `(InteropAt.at 7 move)`.
foreign import at :: forall a. Int -> a -> a
